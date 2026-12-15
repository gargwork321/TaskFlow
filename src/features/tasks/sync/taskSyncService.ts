import { isTaskRecurrence } from '../domain/taskRecurrence';
import type { PendingTaskSyncOperation } from '../data/taskSyncQueue';
import type {
  TaskSyncPage,
  TaskSyncRevision,
  TaskSyncSnapshot,
} from '../domain/Task';
import {
  acknowledgeTaskSyncOperation,
  applyTaskSyncPage,
  getTaskSyncCursor,
  listReadyTaskSyncOperations,
  recordTaskSyncFailure,
} from '../data/tasksRepository';

const REQUEST_TIMEOUT_MS = 4_000;
const INITIAL_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
const MAX_FEED_PAGES = 5;

type SyncResult =
  | {
      kind: 'acknowledged';
      snapshot?: TaskSyncSnapshot;
      revision?: TaskSyncRevision;
    }
  | { kind: 'retry' | 'failed'; message: string };

let syncInProgress = false;

const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

const isOptionalText = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === 'string';

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isStreamId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const readSyncSnapshot = (
  value: unknown,
  taskId: string,
): TaskSyncSnapshot | undefined => {
  if (!isObject(value)) {
    return;
  }
  const {
    id,
    deletedAt,
    title,
    description,
    priority,
    isCompleted,
    completedAt,
    dueDate,
    createdAt,
    updatedAt,
    list,
    reminder,
    recurrence,
  } = value;
  if (id !== taskId) {
    return;
  }
  if (deletedAt !== undefined) {
    return isTimestamp(deletedAt) ? { id, deletedAt } : undefined;
  }
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    (priority !== 'low' && priority !== 'medium' && priority !== 'high') ||
    typeof isCompleted !== 'boolean' ||
    (completedAt !== undefined &&
      (!isCompleted || !isTimestamp(completedAt))) ||
    !isTimestamp(createdAt) ||
    !isTimestamp(updatedAt) ||
    !isOptionalText(description) ||
    !isOptionalText(dueDate) ||
    !isOptionalText(list) ||
    !isOptionalText(reminder) ||
    (recurrence !== undefined && !isTaskRecurrence(recurrence))
  ) {
    return;
  }
  return {
    id,
    title,
    description,
    priority,
    isCompleted,
    completedAt,
    dueDate,
    createdAt,
    updatedAt,
    list,
    reminder,
    recurrence,
  };
};

const createRequest = (signal: AbortSignal) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) {
    abort();
  }
  signal.addEventListener('abort', abort);
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    },
  };
};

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

  const request = createRequest(signal);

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
      signal: request.signal,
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
    if (isObject(receipt) && receipt.operationId === operation.operationId) {
      if (!('task' in receipt)) {
        return { kind: 'acknowledged' };
      }
      const snapshot = readSyncSnapshot(receipt.task, operation.taskId);
      if (
        snapshot &&
        isStreamId(receipt.streamId) &&
        isVersion(receipt.version)
      ) {
        return {
          kind: 'acknowledged',
          snapshot,
          revision: { streamId: receipt.streamId, version: receipt.version },
        };
      }
      if (
        snapshot &&
        receipt.streamId === undefined &&
        receipt.version === undefined
      ) {
        return { kind: 'acknowledged', snapshot };
      }
    }
    // The API may have applied the operation before the receipt was lost.
    return { kind: 'retry', message: 'The sync acknowledgement was invalid.' };
  } catch {
    return {
      kind: 'retry',
      message: request.signal.aborted
        ? 'The sync request timed out.'
        : 'The sync API could not be reached.',
    };
  } finally {
    request.dispose();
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
        await acknowledgeTaskSyncOperation(
          operation.operationId,
          result.snapshot,
          result.revision,
        );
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

const readSyncPage = (
  value: unknown,
  previous: Awaited<ReturnType<typeof getTaskSyncCursor>>,
): TaskSyncPage | undefined => {
  if (
    !isObject(value) ||
    !isStreamId(value.streamId) ||
    !Array.isArray(value.changes) ||
    typeof value.hasMore !== 'boolean'
  ) {
    return;
  }
  let cursor = value.streamId === previous.streamId ? previous.cursor : 0;
  const changes: TaskSyncPage['changes'] = [];
  for (const entry of value.changes) {
    if (
      !isObject(entry) ||
      !isVersion(entry.version) ||
      entry.version <= cursor ||
      !isObject(entry.task) ||
      typeof entry.task.id !== 'string' ||
      !entry.task.id
    ) {
      return;
    }
    const task = readSyncSnapshot(entry.task, entry.task.id);
    if (!task) {
      return;
    }
    changes.push({ version: entry.version, task });
    cursor = entry.version;
  }
  if (value.nextCursor !== cursor || (value.hasMore && changes.length === 0)) {
    return;
  }
  return {
    streamId: value.streamId,
    changes,
    nextCursor: cursor,
    hasMore: value.hasMore,
  };
};

export const downloadTaskChanges = async (
  endpoint: string,
  signal: AbortSignal,
) => {
  let changed = false;
  for (
    let pageNumber = 0;
    pageNumber < MAX_FEED_PAGES && !signal.aborted;
    pageNumber += 1
  ) {
    const previous = await getTaskSyncCursor();
    const stream = previous.streamId ? `&stream=${previous.streamId}` : '';
    const request = createRequest(signal);
    let page: TaskSyncPage | undefined;
    try {
      const response = await fetch(
        `${endpoint}?after=${previous.cursor}${stream}`,
        { signal: request.signal },
      );
      if (response.ok) {
        page = readSyncPage(await response.json(), previous);
      }
    } catch {
      return { changed, available: false };
    } finally {
      request.dispose();
    }
    if (!page || signal.aborted) {
      return { changed, available: false };
    }
    changed = (await applyTaskSyncPage(page)) || changed;
    if (!page.hasMore) {
      break;
    }
  }
  return { changed, available: !signal.aborted };
};
