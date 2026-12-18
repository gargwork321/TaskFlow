/* eslint-env es2020 */

import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { createTaskSyncHandler } from '../scripts/task-sync-server.cjs';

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
const changeEndpoint = 'http://127.0.0.1:3001/task-changes';
const originalFetch = globalThis.fetch;
let directory;
let sqlite;
let closeConnection;
let remoteDatabase;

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

const openMockApi = (filename = 'remote.db') => {
  remoteDatabase?.close();
  remoteDatabase = new DatabaseSync(join(directory, filename));
  const handleRequest = createTaskSyncHandler(remoteDatabase);
  return async (url, { body, headers, method } = {}) => {
    const parsedUrl = new URL(url);
    const request = Readable.from(body ? [Buffer.from(body)] : []);
    Object.assign(request, {
      headers: { 'content-type': headers?.['Content-Type'] },
      method: method ?? 'GET',
      url: parsedUrl.pathname + parsedUrl.search,
    });
    let status;
    let receipt;
    await handleRequest(request, {
      writeHead: code => {
        status = code;
      },
      end: data => {
        receipt = JSON.parse(data);
      },
    });
    return {
      status,
      ok: status >= 200 && status < 300,
      json: async () => receipt,
    };
  };
};

const remoteSnapshot = id => {
  const row = remoteDatabase
    .prepare('SELECT snapshot FROM remote_tasks WHERE task_id = ?')
    .get(id);
  return row && JSON.parse(row.snapshot);
};

const sendRemoteOperation = async (
  fetchMockApi,
  operationType,
  payload,
  operationId = 'a'.repeat(32),
  expectedStatus = 200,
) => {
  const response = await fetchMockApi(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operationId,
      taskId: payload.id,
      operationType,
      payload,
    }),
  });
  expect(response.status).toBe(expectedStatus);
  return response.json();
};

const sync = (signal = new AbortController().signal) =>
  loadSyncService().syncPendingTaskOperations(endpoint, signal);

const download = () =>
  loadSyncService().downloadTaskChanges(
    changeEndpoint,
    new AbortController().signal,
  );

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'taskflow-test-'));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
  closeConnection?.();
  closeConnection = undefined;
  remoteDatabase?.close();
  remoteDatabase = undefined;
  rmSync(directory, { recursive: true, force: true });
});

test('starts a new installation empty and records walkthrough completion across launches', async () => {
  let repository = reopenRepository();
  await repository.getAppPreferences();
  expect(await repository.isOnboardingPending()).toBe(true);
  expect((await repository.initializeTasksDatabase()).tasks).toEqual([]);

  repository = reopenRepository();
  expect(await repository.isOnboardingPending()).toBe(true);
  await repository.completeOnboarding();
  await repository.saveAppPreferences(await repository.getAppPreferences());

  repository = reopenRepository();
  expect(await repository.isOnboardingPending()).toBe(false);
  expect((await repository.initializeTasksDatabase()).tasks).toEqual([]);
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

  // Older installations already have a task database without a walkthrough marker.
  sqlite.exec("DELETE FROM app_metadata WHERE key = 'onboarding_pending'");
  repository = reopenRepository();
  expect(await repository.isOnboardingPending()).toBe(false);
  const restored = await repository.initializeTasksDatabase();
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

test('deletes every task atomically, queues deletions once, and stays empty after restart', async () => {
  let repository = reopenRepository();
  const sample = createTask('sample', 'Sample task');
  const completed = { ...createTask('completed', 'Done'), isCompleted: true };
  const removed = createTask('removed', 'Already removed');
  await repository.initializeTasksDatabase([sample]);
  await repository.createTask(completed);
  await repository.createTask(removed);
  await repository.deleteTask(removed.id);

  const beforeDelete = await repository.getTaskList();
  await expect(repository.deleteTask(undefined)).rejects.toThrow();
  expect(await repository.getTaskList()).toEqual(beforeDelete);
  sqlite.exec(`
    CREATE TRIGGER reject_batch_delete
    BEFORE INSERT ON task_sync_operations
    WHEN NEW.task_id = 'completed' AND NEW.operation_type = 'delete'
    BEGIN SELECT RAISE(ABORT, 'Outbox write failed'); END
  `);
  await expect(repository.deleteAllTasks()).rejects.toThrow(
    'Outbox write failed',
  );
  expect(await repository.getTaskList()).toEqual(beforeDelete);
  sqlite.exec('DROP TRIGGER reject_batch_delete');

  await repository.deleteAllTasks();
  await repository.deleteAllTasks();
  repository = reopenRepository();
  expect((await repository.initializeTasksDatabase([sample])).tasks).toEqual(
    [],
  );
  const operations = await repository.listReadyTaskSyncOperations(Date.now());
  expect(
    operations
      .filter(operation => operation.operationType === 'delete')
      .map(operation => operation.taskId)
      .sort(),
  ).toEqual([completed.id, removed.id, sample.id]);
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

test('keeps an offline deletion queued across restart until the mock API acknowledges it', async () => {
  jest.useFakeTimers({ now: new Date('2026-12-07T12:01:00.000Z') });
  let repository = reopenRepository();
  const mockApi = openMockApi();
  globalThis.fetch = jest.fn(mockApi);
  const task = createTask('offline-delete', 'Remove me');
  await repository.initializeTasksDatabase([]);
  await repository.createTask(task);
  await sync();
  expect(remoteSnapshot(task.id)).toMatchObject({ title: task.title });

  await repository.deleteTask(task.id);
  const [deletion] = await repository.listReadyTaskSyncOperations(Date.now());
  const tombstone = JSON.parse(deletion.payloadJson);
  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  expect(await repository.getTaskList()).toEqual({
    tasks: [],
    sync: { pending: 1, failed: 0, retrying: 0 },
  });
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([
    deletion,
  ]);

  const offline = new AbortController();
  offline.abort();
  await sync(offline.signal);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(remoteSnapshot(task.id)).toMatchObject({ title: task.title });

  await sync();
  expect(remoteSnapshot(task.id)).toEqual(tombstone);
  expect(await repository.getTaskList()).toEqual({
    tasks: [],
    sync: { pending: 0, failed: 0, retrying: 0 },
  });
  expect(
    sqlite
      .prepare('SELECT deleted_at, sync_status FROM tasks WHERE id = ?')
      .get(task.id),
  ).toMatchObject({ deleted_at: tombstone.deletedAt, sync_status: 'synced' });
});

test('replays an interrupted upload after both databases reopen without applying it twice', async () => {
  let repository = reopenRepository();
  let mockApi = openMockApi();
  await repository.initializeTasksDatabase([]);
  const task = createTask('interrupted', 'First upload');
  await repository.createTask(task);
  const [operation] = await repository.listReadyTaskSyncOperations(Date.now());
  const interrupted = new AbortController();
  const firstFetch = jest.fn(async (...args) => {
    const response = await mockApi(...args);
    interrupted.abort();
    return response;
  });
  globalThis.fetch = firstFetch;
  await sync(interrupted.signal);
  const sentBody = firstFetch.mock.calls[0][1].body;
  expect(remoteSnapshot(task.id)).toMatchObject({ title: task.title });

  // An edit at the same timestamp wins by server arrival order. Replaying the
  // interrupted operation must leave that edit in place.
  const otherEdit = { ...task, title: 'Second client edit' };
  await sendRemoteOperation(mockApi, 'update', otherEdit);
  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  mockApi = openMockApi();
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([
    operation,
  ]);
  const replayFetch = jest.fn(mockApi);
  globalThis.fetch = replayFetch;
  await sync();

  expect(replayFetch.mock.calls[0][1].body).toBe(sentBody);
  expect(
    remoteDatabase
      .prepare('SELECT COUNT(*) AS count FROM applied_operations')
      .get().count,
  ).toBe(2);
  expect(remoteSnapshot(task.id)).toMatchObject({ title: otherEdit.title });
  const result = await repository.getTaskList();
  expect(result.tasks[0]).toMatchObject({
    title: otherEdit.title,
    syncStatus: 'synced',
  });
  expect(result.sync.pending).toBe(0);
});

test('recovers a persisted processing row with its original operation ID', async () => {
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  await repository.createTask(createTask('processing', 'Resume processing'));
  const [operation] = await repository.listReadyTaskSyncOperations(Date.now());
  sqlite
    .prepare(
      "UPDATE task_sync_operations SET status = 'processing' WHERE operation_id = ?",
    )
    .run(operation.operationId);

  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([
    operation,
  ]);
});

test('keeps later queued edits visible until the remote winner can safely be applied', async () => {
  jest.useFakeTimers({ now: new Date(date) });
  const repository = reopenRepository();
  const mockApi = openMockApi();
  await repository.initializeTasksDatabase([]);
  const task = createTask('conflicting-edits', 'Earlier local create');
  const localEdit = { ...task, title: 'Later local edit' };
  const remoteEdit = {
    ...task,
    title: 'Newest remote edit',
    isCompleted: true,
    list: 'Work',
    updatedAt: '2026-12-07T12:02:00.000Z',
  };
  await repository.createTask(task);
  jest.setSystemTime(new Date('2026-12-07T12:01:00.000Z'));
  await repository.saveTask(localEdit);
  await sendRemoteOperation(mockApi, 'update', remoteEdit);

  globalThis.fetch = jest.fn(async (...args) => {
    expect((await repository.getTaskList()).tasks[0].title).toBe(
      localEdit.title,
    );
    return mockApi(...args);
  });
  await sync();
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  expect(remoteSnapshot(task.id)).toMatchObject({ title: remoteEdit.title });
  expect(await repository.getTaskList()).toEqual({
    tasks: [{ ...remoteEdit, syncStatus: 'synced' }],
    sync: { pending: 0, failed: 0, retrying: 0 },
  });
});

test.each(['equal-time delete', 'newer edit'])(
  'resolves a delete and edit conflict in favor of the %s',
  async winner => {
    jest.useFakeTimers({ now: new Date(date) });
    const repository = reopenRepository();
    const mockApi = openMockApi();
    globalThis.fetch = jest.fn(mockApi);
    await repository.initializeTasksDatabase([]);
    const task = createTask('delete-conflict', 'Original task');
    await repository.createTask(task);
    await sync();

    const deletedAt = '2026-12-07T12:01:00.000Z';
    const updatedAt =
      winner === 'newer edit' ? '2026-12-07T12:02:00.000Z' : deletedAt;
    const edit = { ...task, title: 'Remote edit', updatedAt };
    jest.setSystemTime(new Date(deletedAt));
    await repository.deleteTask(task.id);
    await sendRemoteOperation(mockApi, 'update', edit);
    await sync();

    const result = await repository.getTaskList();
    expect(result.sync.pending).toBe(0);
    if (winner === 'equal-time delete') {
      expect(result.tasks).toEqual([]);
      expect(remoteSnapshot(task.id)).toEqual({ id: task.id, deletedAt });
      await sendRemoteOperation(mockApi, 'update', edit, 'b'.repeat(32));
      expect(remoteSnapshot(task.id)).toEqual({ id: task.id, deletedAt });
    } else {
      expect(result.tasks).toEqual([{ ...edit, syncStatus: 'synced' }]);
      expect(remoteSnapshot(task.id)).toMatchObject({ title: edit.title });
    }
  },
);

test('persists feed versions and pages them across a server restart', async () => {
  let api = openMockApi();
  const firstTask = createTask('first-feed-task', 'First');
  const secondTask = createTask('second-feed-task', 'Second');
  const first = await sendRemoteOperation(api, 'create', firstTask);
  const second = await sendRemoteOperation(
    api,
    'create',
    secondTask,
    'b'.repeat(32),
  );
  expect(second.version).toBeGreaterThan(first.version);

  api = openMockApi();
  const firstPage = await (await api(`${changeEndpoint}?limit=1`)).json();
  expect(firstPage).toMatchObject({
    streamId: first.streamId,
    nextCursor: first.version,
    hasMore: true,
    changes: [{ version: first.version, task: { id: firstTask.id } }],
  });
  const secondPage = await (
    await api(
      `${changeEndpoint}?after=${first.version}&stream=${first.streamId}&limit=1`,
    )
  ).json();
  expect(secondPage).toMatchObject({
    nextCursor: second.version,
    hasMore: false,
    changes: [{ version: second.version, task: { id: secondTask.id } }],
  });
  expect(await sendRemoteOperation(api, 'create', firstTask)).toEqual(first);
  await sendRemoteOperation(
    api,
    'create',
    { ...firstTask, title: 'Reused ID' },
    'a'.repeat(32),
    409,
  );
  expect(remoteSnapshot(firstTask.id).title).toBe(firstTask.title);
});

test('downloads remote tasks and deletions and resumes from the stored cursor', async () => {
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const api = openMockApi();
  globalThis.fetch = jest.fn(api);
  const task = createTask('downloaded', 'Remote task');
  const create = await sendRemoteOperation(api, 'create', task);
  expect(await download()).toEqual({ changed: true, available: true });
  expect((await repository.getTaskList()).tasks).toEqual([
    { ...task, syncStatus: 'synced' },
  ]);

  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  expect(await repository.getTaskSyncCursor()).toEqual({
    streamId: create.streamId,
    cursor: create.version,
  });
  const tombstone = { id: task.id, deletedAt: '2026-12-07T12:01:00.000Z' };
  const deletion = await sendRemoteOperation(
    api,
    'delete',
    tombstone,
    'b'.repeat(32),
  );
  expect(await download()).toEqual({ changed: true, available: true });
  expect((await repository.getTaskList()).tasks).toEqual([]);
  expect(await repository.getTaskSyncCursor()).toEqual({
    streamId: create.streamId,
    cursor: deletion.version,
  });
  expect(await download()).toEqual({ changed: false, available: true });
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([]);
});

test('reconciles a losing local edit at the same server version already downloaded', async () => {
  jest.useFakeTimers({ now: new Date(date) });
  const repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const api = openMockApi();
  globalThis.fetch = jest.fn(api);
  const remote = {
    ...createTask('shared', 'Remote edit'),
    updatedAt: '2026-12-07T12:03:00.000Z',
  };
  const original = await sendRemoteOperation(api, 'create', remote);
  await download();

  jest.setSystemTime(new Date('2026-12-07T12:01:00.000Z'));
  await repository.saveTask({ ...remote, title: 'Queued local edit' });
  expect(
    (await repository.getTaskList()).tasks.find(task => task.id === remote.id),
  ).toMatchObject({ title: 'Queued local edit', syncStatus: 'pending' });

  await sync();
  expect(
    (await repository.getTaskList()).tasks.find(task => task.id === remote.id),
  ).toMatchObject({
    title: remote.title,
    updatedAt: remote.updatedAt,
    syncStatus: 'synced',
  });
  expect(await sendRemoteOperation(api, 'create', remote)).toEqual(original);
});

test('advances the feed past a queued edit without replacing it before upload', async () => {
  jest.useFakeTimers({ now: new Date(date) });
  const repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const api = openMockApi();
  globalThis.fetch = jest.fn(api);
  const task = createTask('pending-download', 'Original title');
  await sendRemoteOperation(api, 'create', task);
  await download();

  jest.setSystemTime(new Date('2026-12-07T12:01:00.000Z'));
  await repository.saveTask({ ...task, title: 'Unsynced local edit' });
  const remote = {
    ...task,
    title: 'Newer remote edit',
    updatedAt: '2026-12-07T12:02:00.000Z',
  };
  const receipt = await sendRemoteOperation(
    api,
    'update',
    remote,
    'b'.repeat(32),
  );
  expect(await download()).toEqual({ changed: false, available: true });
  expect((await repository.getTaskList()).tasks[0].title).toBe(
    'Unsynced local edit',
  );
  expect((await repository.getTaskSyncCursor()).cursor).toBe(receipt.version);

  await sync();
  expect((await repository.getTaskList()).tasks[0].title).toBe(remote.title);
});

test('starts at the beginning when a new server has a different stream', async () => {
  const repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  let api = openMockApi();
  globalThis.fetch = jest.fn(api);
  const localCopy = createTask('stream-task', 'First server');
  const first = await sendRemoteOperation(api, 'create', localCopy);
  await download();
  api = openMockApi('replacement.db');
  globalThis.fetch = jest.fn(api);
  const fromReplacement = { ...localCopy, title: 'Replacement server' };
  const replacement = await sendRemoteOperation(api, 'create', fromReplacement);
  expect(replacement.streamId).not.toBe(first.streamId);
  expect(replacement.version).toBe(first.version);
  expect(await download()).toEqual({ changed: true, available: true });
  expect((await repository.getTaskList()).tasks[0].title).toBe(
    fromReplacement.title,
  );
});

test('upgrades a version-three device database and a legacy server without losing tasks or operation IDs', async () => {
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const local = createTask('old-device-task', 'Saved before upgrade');
  await repository.createTask(local);
  const [queued] = await repository.listReadyTaskSyncOperations(Date.now());
  sqlite.exec(
    'DROP TABLE task_sync_feed; DROP TABLE task_sync_versions; ALTER TABLE tasks DROP COLUMN recurrence; ALTER TABLE tasks DROP COLUMN completed_at; PRAGMA user_version = 3;',
  );

  const legacy = new DatabaseSync(join(directory, 'remote.db'));
  legacy.exec(`
    CREATE TABLE remote_tasks (task_id TEXT PRIMARY KEY, snapshot TEXT NOT NULL);
    CREATE TABLE applied_operations (operation_id TEXT PRIMARY KEY);
  `);
  const saved = createTask('old-server-task', 'Stored by the old server');
  legacy
    .prepare('INSERT INTO remote_tasks VALUES (?, ?)')
    .run(saved.id, JSON.stringify(saved));
  legacy
    .prepare('INSERT INTO applied_operations VALUES (?)')
    .run('a'.repeat(32));
  legacy.close();

  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const api = openMockApi();
  globalThis.fetch = jest.fn(api);
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([
    queued,
  ]);
  await download();
  expect((await repository.getTaskList()).tasks.map(task => task.id)).toEqual([
    saved.id,
    local.id,
  ]);
  await sendRemoteOperation(api, 'create', {
    ...saved,
    title: 'Duplicate replay',
  });
  expect(remoteSnapshot(saved.id).title).toBe(saved.title);
});

test('advances a monthly task once per occurrence and syncs the next occurrence', async () => {
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const due = new Date(2027, 0, 31, 10);
  const task = {
    ...createTask('monthly', 'Monthly review'),
    dueDate: due.toISOString(),
    reminder: 'At due time',
    recurrence: {
      frequency: 'Monthly',
      seriesId: 'monthly',
      occurrence: 0,
      anchorDay: 31,
    },
  };
  await repository.createTask(task);
  await Promise.all([
    repository.updateTaskFields(task.id, { isCompleted: true }),
    repository.updateTaskFields(task.id, { isCompleted: true }),
  ]);
  repository = reopenRepository();
  const { tasks } = await repository.initializeTasksDatabase([]);
  const active = tasks.filter(item => !item.isCompleted);
  expect(active).toEqual([
    expect.objectContaining({
      id: 'repeat-monthly-1',
      dueDate: new Date(2027, 1, 28, 10).toISOString(),
      reminder: task.reminder,
      recurrence: { ...task.recurrence, occurrence: 1 },
    }),
  ]);
  expect(tasks.find(item => item.id === task.id)).toMatchObject({
    isCompleted: true,
    dueDate: due.toISOString(),
  });

  globalThis.fetch = jest.fn(openMockApi());
  await loadSyncService().syncPendingTaskOperations(
    endpoint,
    new AbortController().signal,
    () => {},
  );
  expect(remoteSnapshot(active[0].id).recurrence).toEqual(active[0].recurrence);
  await repository.updateTaskFields(active[0].id, { isCompleted: true });
  expect((await repository.getTaskList()).tasks).toContainEqual(
    expect.objectContaining({
      id: 'repeat-monthly-2',
      dueDate: new Date(2027, 2, 31, 10).toISOString(),
    }),
  );
});

test('upgrades legacy completions and syncs known completion times through reopen and edits', async () => {
  jest.useFakeTimers({ now: new Date(date) });
  let repository = reopenRepository();
  const legacy = {
    ...createTask('legacy', 'Legacy completion'),
    isCompleted: true,
  };
  await repository.initializeTasksDatabase([legacy]);
  sqlite.exec(
    'ALTER TABLE tasks DROP COLUMN completed_at; PRAGMA user_version = 5;',
  );

  repository = reopenRepository();
  const migrated = await repository.initializeTasksDatabase([legacy]);
  expect(migrated.tasks[0].isCompleted).toBe(true);
  expect(migrated.tasks[0].completedAt).toBeUndefined();
  await repository.updateTaskFields(legacy.id, { title: 'Edited legacy task' });
  expect((await repository.getTaskList()).tasks[0].completedAt).toBeUndefined();

  const task = createTask('timed-completion', 'New task');
  await repository.createTask(task);
  const completedAt = '2026-12-07T12:01:00.000Z';
  jest.setSystemTime(new Date(completedAt));
  await repository.updateTaskFields(task.id, { isCompleted: true });
  jest.setSystemTime(new Date('2026-12-07T12:02:00.000Z'));
  await repository.saveTask({
    ...task,
    title: 'Edited after completion',
    isCompleted: true,
  });
  expect((await repository.getTaskList()).tasks[0].completedAt).toBe(
    completedAt,
  );

  repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  globalThis.fetch = jest.fn(openMockApi());
  await sync();
  expect(remoteSnapshot(task.id).completedAt).toBe(completedAt);
  expect((await repository.getTaskList()).tasks[0].completedAt).toBe(
    completedAt,
  );

  const remoteCompletedAt = '2026-12-07T12:03:00.000Z';
  await sendRemoteOperation(globalThis.fetch, 'create', {
    ...createTask('remote-completion', 'Completed remotely'),
    isCompleted: true,
    completedAt: remoteCompletedAt,
    updatedAt: remoteCompletedAt,
  });
  await download();
  expect(
    (await repository.getTaskList()).tasks.find(
      item => item.id === 'remote-completion',
    )?.completedAt,
  ).toBe(remoteCompletedAt);

  jest.setSystemTime(new Date('2026-12-07T12:04:00.000Z'));
  await repository.updateTaskFields(task.id, { isCompleted: false });
  await sync();
  expect(
    (await repository.getTaskList()).tasks.find(item => item.id === task.id)
      ?.completedAt,
  ).toBeUndefined();
  expect(remoteSnapshot(task.id).completedAt).toBeUndefined();
});

test('stores device preferences across restarts without adding sync operations', async () => {
  let repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const defaults = await repository.getAppPreferences();
  const preferences = {
    ...defaults,
    appearance: 'Dark',
    defaultPriority: 'high',
    defaultList: '',
    defaultReminder: 'At due time',
    startTab: 'Calendar',
    defaultTaskSort: 'priority',
    defaultCalendarView: 'Week',
    weekStartsOn: 'Monday',
    remindersEnabled: false,
  };
  await repository.saveAppPreferences(preferences);
  repository = reopenRepository();
  expect(await repository.getAppPreferences()).toEqual(preferences);
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([]);

  sqlite
    .prepare('UPDATE app_metadata SET value = ? WHERE key = ?')
    .run(
      JSON.stringify({ appearance: 'Dark', remindersEnabled: false }),
      'app_preferences',
    );
  expect(await repository.getAppPreferences()).toEqual({
    ...defaults,
    appearance: 'Dark',
    remindersEnabled: false,
  });
});

test('allocates unique task IDs for concurrent creates without changing the queue', async () => {
  const repository = reopenRepository();
  await repository.initializeTasksDatabase([]);
  const ids = await Promise.all(
    Array.from({ length: 32 }, () => repository.generateTaskId()),
  );
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.every(id => /^task-[0-9a-f]{32}$/.test(id))).toBe(true);
  expect(await repository.listReadyTaskSyncOperations(Date.now())).toEqual([]);
});
