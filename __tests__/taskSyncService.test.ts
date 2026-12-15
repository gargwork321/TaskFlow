import {
  acknowledgeTaskSyncOperation,
  listReadyTaskSyncOperations,
  recordTaskSyncFailure,
} from '../src/features/tasks/data/tasksRepository';
import { syncPendingTaskOperations } from '../src/features/tasks/sync/taskSyncService';

jest.mock('../src/features/tasks/data/tasksRepository', () => ({
  acknowledgeTaskSyncOperation: jest.fn(),
  listReadyTaskSyncOperations: jest.fn(),
  recordTaskSyncFailure: jest.fn(),
}));

const endpoint = 'http://127.0.0.1:3001/task-operations';
const now = 1_800_000_000_000;
const operation = {
  operationId: 'create-a',
  taskId: 'task-a',
  operationType: 'create' as const,
  payloadJson: '{"id":"task-a"}',
  createdAt: '2027-01-15T08:00:00.000Z',
  retryCount: 0,
  lastError: null,
};
const originalFetch = globalThis.fetch;
const fetchMock: jest.MockedFunction<typeof fetch> = jest.fn();

const response = (status: number, receipt?: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => receipt,
  } as Response);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  globalThis.fetch = fetchMock;
  jest.mocked(listReadyTaskSyncOperations).mockResolvedValue([operation]);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test.each([
  [503, 0, 5_000],
  [429, 1, 10_000],
  [408, 2, 20_000],
  [500, 12, 300_000],
])(
  'backs off HTTP %i after %i failed attempts',
  async (status, count, delay) => {
    jest
      .mocked(listReadyTaskSyncOperations)
      .mockResolvedValue([{ ...operation, retryCount: count }]);
    fetchMock.mockResolvedValue(response(status));

    await expect(
      syncPendingTaskOperations(endpoint, new AbortController().signal),
    ).resolves.toBe(false);

    expect(recordTaskSyncFailure).toHaveBeenCalledWith(operation.operationId, {
      message: `The sync API returned HTTP ${status}.`,
      retryAt: now + delay,
    });
    expect(acknowledgeTaskSyncOperation).not.toHaveBeenCalled();
  },
);

test('schedules a retry when a request times out while still online', async () => {
  jest.useFakeTimers({ now });
  fetchMock.mockImplementation(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(new Error('Request aborted'));
        });
      }),
  );

  const attempt = syncPendingTaskOperations(
    endpoint,
    new AbortController().signal,
  );
  await jest.advanceTimersByTimeAsync(4_000);
  await expect(attempt).resolves.toBe(false);

  expect(recordTaskSyncFailure).toHaveBeenCalledWith(operation.operationId, {
    message: 'The sync request timed out.',
    retryAt: now + 9_000,
  });
});

test('reuses the operation ID after an invalid acknowledgement', async () => {
  fetchMock
    .mockResolvedValueOnce(
      response(200, { operationId: 'different-operation' }),
    )
    .mockResolvedValueOnce(
      response(200, { operationId: operation.operationId }),
    );

  const { signal } = new AbortController();
  await expect(syncPendingTaskOperations(endpoint, signal)).resolves.toBe(
    false,
  );
  expect(recordTaskSyncFailure).toHaveBeenCalledWith(operation.operationId, {
    message: 'The sync acknowledgement was invalid.',
    retryAt: now + 5_000,
  });
  expect(acknowledgeTaskSyncOperation).not.toHaveBeenCalled();

  jest.mocked(Date.now).mockReturnValue(now + 5_000);
  await expect(syncPendingTaskOperations(endpoint, signal)).resolves.toBe(true);
  expect(fetchMock.mock.calls[1][1]?.body).toBe(
    fetchMock.mock.calls[0][1]?.body,
  );
  expect(acknowledgeTaskSyncOperation).toHaveBeenCalledWith(
    operation.operationId,
    undefined,
    undefined,
  );
});

test('keeps an operation queued when the acknowledgement carries another task', async () => {
  fetchMock.mockResolvedValue(
    response(200, {
      operationId: operation.operationId,
      task: { id: 'unrelated-task', deletedAt: '2026-12-07T12:00:00.000Z' },
    }),
  );

  await syncPendingTaskOperations(endpoint, new AbortController().signal);

  expect(acknowledgeTaskSyncOperation).not.toHaveBeenCalled();
  expect(recordTaskSyncFailure).toHaveBeenCalledWith(operation.operationId, {
    message: 'The sync acknowledgement was invalid.',
    retryAt: now + 5_000,
  });
});

test('stops automatic retries for a rejected task and continues unrelated tasks', async () => {
  const laterEdit = {
    ...operation,
    operationId: 'edit-a',
    operationType: 'update' as const,
  };
  const anotherTask = {
    ...operation,
    operationId: 'create-b',
    taskId: 'task-b',
    payloadJson: '{"id":"task-b"}',
  };
  jest
    .mocked(listReadyTaskSyncOperations)
    .mockResolvedValue([operation, laterEdit, anotherTask]);
  fetchMock
    .mockResolvedValueOnce(response(422))
    .mockResolvedValueOnce(response(200, { operationId: 'create-b' }));

  await expect(
    syncPendingTaskOperations(endpoint, new AbortController().signal),
  ).resolves.toBe(true);

  expect(recordTaskSyncFailure).toHaveBeenCalledWith(operation.operationId, {
    message: 'The sync API returned HTTP 422.',
    retryAt: undefined,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(acknowledgeTaskSyncOperation).toHaveBeenCalledTimes(1);
  expect(acknowledgeTaskSyncOperation).toHaveBeenCalledWith(
    'create-b',
    undefined,
    undefined,
  );
});

test('leaves the operation untouched if connectivity drops during the request', async () => {
  const controller = new AbortController();
  fetchMock.mockImplementation(async () => {
    controller.abort();
    return response(200, { operationId: operation.operationId });
  });

  await expect(
    syncPendingTaskOperations(endpoint, controller.signal),
  ).resolves.toBe(false);

  expect(acknowledgeTaskSyncOperation).not.toHaveBeenCalled();
  expect(recordTaskSyncFailure).not.toHaveBeenCalled();
});

test('reports sync progress only when an operation starts', async () => {
  const onOperationStarted = jest.fn();
  const { signal } = new AbortController();
  jest.mocked(listReadyTaskSyncOperations).mockResolvedValueOnce([]);

  await syncPendingTaskOperations(endpoint, signal, onOperationStarted);
  expect(onOperationStarted).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();

  fetchMock.mockImplementation(async () => {
    expect(onOperationStarted).toHaveBeenCalledWith(operation.taskId);
    return response(200, { operationId: operation.operationId });
  });
  await syncPendingTaskOperations(endpoint, signal, onOperationStarted);
  expect(onOperationStarted).toHaveBeenCalledTimes(1);
});
