import type { PendingTaskSyncOperation } from '../data/taskSyncQueue';
import {
  acknowledgeTaskSyncOperation,
  listReadyTaskSyncOperations,
  recordTaskSyncFailure,
} from '../data/tasksRepository';

const REQUEST_TIMEOUT_MS = 4_000;
const INITIAL_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 5 * 60_000;

type SyncResult =
  | { kind: 'acknowledged' }
  | { kind: 'retry' | 'failed'; message: string };

let syncInProgress = false;

const sendTaskSyncOperation = async (
  endpoint: string,
  operation: PendingTaskSyncOperation,
  signal: AbortSignal,
): Promise<SyncResult> => {
  let payload: unknown;
  try {
    payload = JSON.parse(operation.payloadJson);
  } catch {
    return { kind: 'failed', message: 'The queued task payload is invalid.' };
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort);
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operationId: operation.operationId,
        taskId: operation.taskId,
        operationType: operation.operationType,
        payload,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const { status } = response;
      const retryable = status === 408 || status === 429 || status >= 500;
      return {
        kind: retryable ? 'retry' : 'failed',
        message: `The sync API returned HTTP ${status}.`,
      };
    }

    const receipt: unknown = await response.json().catch(() => null);
    if (
      typeof receipt === 'object' &&
      receipt !== null &&
      'operationId' in receipt &&
      receipt.operationId === operation.operationId
    ) {
      return { kind: 'acknowledged' };
    }
    // The API may have applied the operation before the receipt was lost.
    return { kind: 'retry', message: 'The sync acknowledgement was invalid.' };
  } catch {
    return {
      kind: 'retry',
      message: controller.signal.aborted
        ? 'The sync request timed out.'
        : 'The sync API could not be reached.',
    };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
};

export const syncPendingTaskOperations = async (
  endpoint: string,
  signal: AbortSignal,
  onOperationStarted?: (taskId: string) => void,
): Promise<boolean> => {
  if (syncInProgress || signal.aborted) {
    return false;
  }

  syncInProgress = true;
  try {
    let taskStatusChanged = false;
    const blockedTasks = new Set<string>();
    const operations = await listReadyTaskSyncOperations(Date.now());

    for (const operation of operations) {
      if (signal.aborted) {
        break;
      }
      if (blockedTasks.has(operation.taskId)) {
        continue;
      }

      onOperationStarted?.(operation.taskId);
      const result = await sendTaskSyncOperation(endpoint, operation, signal);
      if (signal.aborted) {
        break;
      }

      if (result.kind === 'acknowledged') {
        await acknowledgeTaskSyncOperation(operation.operationId);
        taskStatusChanged = true;
        continue;
      }

      blockedTasks.add(operation.taskId);
      const retryAt =
        result.kind === 'retry'
          ? Date.now() +
            Math.min(
              INITIAL_RETRY_DELAY_MS * 2 ** operation.retryCount,
              MAX_RETRY_DELAY_MS,
            )
          : undefined;
      await recordTaskSyncFailure(operation.operationId, {
        message: result.message,
        retryAt,
      });
      taskStatusChanged ||= result.kind === 'failed';
    }

    return taskStatusChanged;
  } finally {
    syncInProgress = false;
  }
};
