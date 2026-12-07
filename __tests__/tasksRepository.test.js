/* eslint-env es2020 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const date = '2026-12-07T12:00:00.000Z';
const createTask = (id, title) => ({
  id,
  title,
  priority: 'medium',
  isCompleted: false,
  createdAt: date,
  updatedAt: date,
  syncStatus: 'pending',
});

const endpoint = 'http://127.0.0.1:3001/task-operations';
const originalFetch = globalThis.fetch;
let directory;
let sqlite;
let closeConnection;

const reopenRepository = () => {
  closeConnection?.();
  const connection = new DatabaseSync(join(directory, 'taskflow.db'));
  sqlite = connection;
  let closed = false;
  const close = () => {
    if (!closed) {
      connection.close();
      closed = true;
    }
  };
  closeConnection = close;

  const execute = async (sql, parameters = []) => ({
    rows: connection.prepare(sql).all(...parameters),
    rowsAffected: Number(
      connection.prepare('SELECT changes() AS count').get()?.count,
    ),
  });
  let transactions = Promise.resolve();
  const transaction = callback => {
    const pending = transactions.then(async () => {
      connection.exec('BEGIN');
      try {
        await callback({ execute });
        connection.exec('COMMIT');
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    });
    transactions = pending.catch(() => undefined);
    return pending;
  };

  // Reset the repository's connection singleton as on an app restart.
  jest.resetModules();
  jest.doMock('@op-engineering/op-sqlite', () => ({
    open: () => ({ execute, transaction, close }),
  }));
  return require('../src/features/tasks/data/tasksRepository');
};

const loadSyncService = () =>
  require('../src/features/tasks/sync/taskSyncService');

const syncAcknowledgement = operationId => ({
  ok: true,
  status: 200,
  json: async () => ({ operationId }),
});

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'taskflow-test-'));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
  closeConnection?.();
  closeConnection = undefined;
  rmSync(directory, { recursive: true, force: true });
});

test('persists task creation, edits, completion, reopening, and deletion', async () => {
  let repository = reopenRepository();
  const sample = createTask('sample', 'Sample task');
  const task = {
    ...createTask('task-1', 'Pack bags'),
    description: 'Bring a coat',
  };

  await repository.initializeTasksDatabase([sample]);
  await repository.createTask(task);
  expect((await repository.getTaskList()).tasks[0]).toMatchObject(task);

  await repository.saveTask({
    ...task,
    title: 'Pack suitcase',
    description: undefined,
    priority: 'high',
  });
  await repository.updateTaskFields(task.id, { isCompleted: true });
  expect((await repository.getTaskList()).tasks[0]).toMatchObject({
    title: 'Pack suitcase',
    priority: 'high',
    isCompleted: true,
  });

  repository = reopenRepository();
  const restored = await repository.initializeTasksDatabase([sample]);
  expect(restored.tasks.map(item => item.id)).toEqual([task.id, sample.id]);
  expect(restored.tasks[0].description).toBeUndefined();
  expect(restored.tasks[0].isCompleted).toBe(true);

  await repository.updateTaskFields(task.id, { isCompleted: false });
  expect((await repository.getTaskList()).tasks[0].isCompleted).toBe(false);
  await repository.deleteTask(task.id);
  repository = reopenRepository();
  const afterDeletion = await repository.initializeTasksDatabase([sample]);
  expect(afterDeletion.tasks.map(item => item.id)).toEqual([sample.id]);
  const operations = await repository.listReadyTaskSyncOperations(Date.now());
  expect(operations.map(operation => operation.operationType)).toEqual([
    'create',
    'update',
    'update',
    'update',
    'delete',
  ]);
  expect(JSON.parse(operations[4].payloadJson)).toEqual({
    id: task.id,
    deletedAt: expect.any(String),
  });
});

test('rolls back a task write when the queue insert fails', async () => {
  const repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  sqlite.exec(`
    CREATE TRIGGER reject_task_queue_write
    BEFORE INSERT ON task_sync_operations
    BEGIN SELECT RAISE(ABORT, 'Outbox write failed'); END
  `);

  await expect(
    repository.createTask(createTask('task-1', 'Local task')),
  ).rejects.toThrow('Outbox write failed');
  expect(await repository.getTaskList()).toEqual({
    tasks: [],
    sync: { pending: 0, failed: 0, retrying: 0 },
  });
});

test('syncs an offline task after reopening SQLite and receiving acknowledgement', async () => {
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const task = createTask('offline-task', 'Save on airplane mode');
  await repository.createTask(task);
  const [queued] = await repository.listReadyTaskSyncOperations(Date.now());

  repository = reopenRepository();
  const restored = await repository.initializeTasksDatabase([]);
  expect(restored.tasks).toEqual([task]);
  expect(restored.sync.pending).toBe(1);
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([
    queued,
  ]);

  const fetchMock = jest
    .fn()
    .mockResolvedValue(syncAcknowledgement(queued.operationId));
  globalThis.fetch = fetchMock;
  const { syncPendingTaskOperations } = loadSyncService();
  const offline = new AbortController();
  offline.abort();
  await syncPendingTaskOperations(endpoint, offline.signal);
  expect(fetchMock).not.toHaveBeenCalled();

  await syncPendingTaskOperations(endpoint, new AbortController().signal);
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
    operationId: queued.operationId,
    taskId: task.id,
    operationType: 'create',
  });
  expect(await repository.getTaskList()).toEqual({
    tasks: [{ ...task, syncStatus: 'synced' }],
    sync: { pending: 0, failed: 0, retrying: 0 },
  });
});

test('preserves retry timing and the operation ID when an acknowledgement is lost', async () => {
  const now = Date.parse(date);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  await repository.createTask(createTask('retry-task', 'Retry after restart'));
  const [operation] = await repository.listReadyTaskSyncOperations(now);
  const fetchMock = jest
    .fn()
    .mockRejectedValue(new Error('Connection closed before acknowledgement'));
  globalThis.fetch = fetchMock;

  await loadSyncService().syncPendingTaskOperations(
    endpoint,
    new AbortController().signal,
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const sentBody = fetchMock.mock.calls[0][1]?.body;
  expect((await repository.getTaskList()).sync).toEqual({
    pending: 1,
    failed: 0,
    retrying: 1,
  });

  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const retryFetch = jest
    .fn()
    .mockResolvedValue(syncAcknowledgement(operation.operationId));
  globalThis.fetch = retryFetch;
  const { syncPendingTaskOperations } = loadSyncService();
  clock.mockReturnValue(now + 4_999);
  await syncPendingTaskOperations(endpoint, new AbortController().signal);
  expect(retryFetch).not.toHaveBeenCalled();

  clock.mockReturnValue(now + 5_000);
  await syncPendingTaskOperations(endpoint, new AbortController().signal);
  expect(retryFetch).toHaveBeenCalledTimes(1);
  expect(retryFetch.mock.calls[0][1]?.body).toBe(sentBody);
  expect((await repository.getTaskList()).tasks[0].syncStatus).toBe('synced');
});
