import type { PendingTaskSyncOperation } from '../data/taskSyncQueue';
import {
  acknowledgeTaskSyncOperation,
  listPendingTaskSyncOperations,
} from '../data/tasksRepository';

const REQUEST_TIMEOUT_MS = 4_000;

const sendTaskSyncOperation = async (
  endpoint: string,
  operation: PendingTaskSyncOperation,
  signal: AbortSignal,
): Promise<boolean> => {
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
        payload: JSON.parse(operation.payloadJson),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return false;
    }

    const receipt: unknown = await response.json();
    return (
      typeof receipt === 'object' &&
      receipt !== null &&
      'operationId' in receipt &&
      receipt.operationId === operation.operationId
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
};

export const syncPendingTaskOperations = async (
  endpoint: string,
  signal: AbortSignal,
): Promise<boolean> => {
  let acknowledged = false;
  const operations = await listPendingTaskSyncOperations();

  for (const operation of operations) {
    if (signal.aborted) {
      break;
    }
    const received = await sendTaskSyncOperation(endpoint, operation, signal);
    if (!received || signal.aborted) {
      break;
    }

    await acknowledgeTaskSyncOperation(operation.operationId);
    acknowledged = true;
  }

  return acknowledged;
};
