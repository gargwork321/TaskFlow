/* eslint-env node, es2020 */

const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const maxBodyBytes = 64 * 1024;
const maxPageSize = 100;

const isObject = value =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isTimestamp = value =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

function isTaskOperation(value) {
  if (
    !isObject(value) ||
    typeof value.operationId !== 'string' ||
    !/^[0-9a-f]{32}$/.test(value.operationId) ||
    typeof value.taskId !== 'string' ||
    !value.taskId ||
    !isObject(value.payload) ||
    value.payload.id !== value.taskId
  ) {
    return false;
  }

  const { operationType, payload } = value;
  if (operationType === 'delete') {
    return isTimestamp(payload.deletedAt);
  }

  const recurrence = payload.recurrence;
  return (
    (operationType === 'create' || operationType === 'update') &&
    typeof payload.title === 'string' &&
    payload.title.trim().length > 0 &&
    ['low', 'medium', 'high'].includes(payload.priority) &&
    typeof payload.isCompleted === 'boolean' &&
    (payload.completedAt === undefined ||
      (payload.isCompleted && isTimestamp(payload.completedAt))) &&
    isTimestamp(payload.createdAt) &&
    isTimestamp(payload.updatedAt) &&
    (recurrence === undefined ||
      (isObject(recurrence) &&
        ['Daily', 'Weekly', 'Monthly'].includes(recurrence.frequency) &&
        typeof recurrence.seriesId === 'string' &&
        recurrence.seriesId.length > 0 &&
        Number.isSafeInteger(recurrence.occurrence) &&
        recurrence.occurrence >= 0 &&
        Number.isInteger(recurrence.anchorDay) &&
        recurrence.anchorDay >= 1 &&
        recurrence.anchorDay <= 31)) &&
    ['description', 'dueDate', 'list', 'reminder'].every(
      field =>
        payload[field] === undefined || typeof payload[field] === 'string',
    )
  );
}

function replacesRemoteSnapshot(incoming, current) {
  if (!current) {
    return true;
  }
  const difference =
    Date.parse(incoming.deletedAt ?? incoming.updatedAt) -
    Date.parse(current.deletedAt ?? current.updatedAt);
  return difference === 0
    ? incoming.deletedAt !== undefined || current.deletedAt === undefined
    : difference > 0;
}

async function readJson(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      throw new Error('Request body is too large.');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function respond(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

function createTaskSyncHandler(database) {
  database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(`
    CREATE TABLE IF NOT EXISTS remote_tasks (
      task_id TEXT PRIMARY KEY NOT NULL,
      snapshot TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS applied_operations (
      operation_id TEXT PRIMARY KEY NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_versions (
      version INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS sync_stream (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      stream_id TEXT NOT NULL
    );

    INSERT OR IGNORE INTO sync_stream VALUES (1, lower(hex(randomblob(16))));

    INSERT INTO task_versions (task_id)
    SELECT task_id FROM remote_tasks
    WHERE task_id NOT IN (SELECT task_id FROM task_versions)
    ORDER BY task_id;
    `);
    if (
      !database
        .prepare('PRAGMA table_info(applied_operations)')
        .all()
        .some(column => column.name === 'request_hash')
    ) {
      database.exec(
        'ALTER TABLE applied_operations ADD COLUMN request_hash TEXT',
      );
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }

  const { stream_id: streamId } = database
    .prepare('SELECT stream_id FROM sync_stream')
    .get();
  const recordOperation = database.prepare(
    'INSERT INTO applied_operations (operation_id, request_hash) VALUES (?, ?) ON CONFLICT DO NOTHING',
  );
  const readOperation = database.prepare(
    'SELECT request_hash FROM applied_operations WHERE operation_id = ?',
  );
  const readTask = database.prepare(
    `SELECT remote_tasks.snapshot, task_versions.version FROM remote_tasks
     JOIN task_versions USING (task_id) WHERE task_id = ?`,
  );
  // Replacing the index entry assigns a new monotonic version to the task.
  const saveVersion = database.prepare(
    'INSERT OR REPLACE INTO task_versions (task_id) VALUES (?) RETURNING version',
  );
  const saveTask = database.prepare(`
    INSERT INTO remote_tasks (task_id, snapshot) VALUES (?, ?)
    ON CONFLICT (task_id) DO UPDATE SET snapshot = excluded.snapshot
  `);
  const readChanges = database.prepare(`
    SELECT task_versions.version, remote_tasks.snapshot FROM task_versions
    JOIN remote_tasks USING (task_id) WHERE task_versions.version > ?
    ORDER BY task_versions.version LIMIT ?
  `);

  function applyTaskOperation({ operationId, taskId, operationType, payload }) {
    const requestHash = createHash('sha256')
      .update(JSON.stringify([taskId, operationType, payload]))
      .digest('hex');
    database.exec('BEGIN IMMEDIATE');
    try {
      const firstDelivery =
        recordOperation.run(operationId, requestHash).changes === 1;
      if (!firstDelivery) {
        const previousHash = readOperation.get(operationId).request_hash;
        if (previousHash !== null && previousHash !== requestHash) {
          database.exec('COMMIT');
          return null;
        }
      }
      const saved = readTask.get(taskId);
      let winner = saved ? JSON.parse(saved.snapshot) : undefined;
      let version = saved?.version;

      if (firstDelivery) {
        const snapshot =
          operationType === 'delete'
            ? { id: taskId, deletedAt: payload.deletedAt }
            : { ...payload };
        if (operationType !== 'delete') {
          delete snapshot.syncStatus;
          delete snapshot.deletedAt;
        }
        if (replacesRemoteSnapshot(snapshot, winner)) {
          saveTask.run(taskId, JSON.stringify(snapshot));
          ({ version } = saveVersion.get(taskId));
          winner = snapshot;
        }
      }

      database.exec('COMMIT');
      return { operationId, task: winner, streamId, version };
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  return async (request, response) => {
    let url;
    try {
      url = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      respond(response, 400, { error: 'Invalid request URL.' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/task-changes') {
      const after = Number(url.searchParams.get('after') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? maxPageSize);
      if (
        !Number.isSafeInteger(after) ||
        after < 0 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > maxPageSize
      ) {
        respond(response, 400, {
          error: 'Invalid change feed cursor or page size.',
        });
        return;
      }
      const requestedStream = url.searchParams.get('stream');
      const cursor =
        requestedStream && requestedStream !== streamId ? 0 : after;
      try {
        const rows = readChanges.all(cursor, limit + 1);
        respond(response, 200, {
          streamId,
          changes: rows.slice(0, limit).map(row => ({
            version: row.version,
            task: JSON.parse(row.snapshot),
          })),
          nextCursor: rows[Math.min(rows.length, limit) - 1]?.version ?? cursor,
          hasMore: rows.length > limit,
        });
      } catch {
        respond(response, 500, { error: 'Could not read task changes.' });
      }
      return;
    }
    if (request.method !== 'POST' || url.pathname !== '/task-operations') {
      respond(response, 404, { error: 'Unknown route.' });
      return;
    }
    const contentType = request.headers['content-type'] || '';
    if (contentType.split(';')[0] !== 'application/json') {
      respond(response, 415, { error: 'Expected a JSON request.' });
      return;
    }

    let operation;
    try {
      operation = await readJson(request);
    } catch {
      respond(response, 400, { error: 'Invalid JSON request.' });
      return;
    }

    if (!isTaskOperation(operation)) {
      respond(response, 400, { error: 'Invalid task operation.' });
      return;
    }

    let receipt;
    try {
      receipt = applyTaskOperation(operation);
    } catch {
      respond(response, 500, { error: 'Could not apply the task operation.' });
      return;
    }
    if (!receipt) {
      respond(response, 409, {
        error: 'The operation ID already identifies a different request.',
      });
      return;
    }
    respond(response, 200, receipt);
  };
}

if (require.main === module) {
  const port = Number(
    process.env.TASKFLOW_SYNC_PORT || process.env.TASKFLOW_MOCK_PORT || 3001,
  );
  const database = new DatabaseSync(
    process.env.TASKFLOW_SYNC_DB ||
      process.env.TASKFLOW_MOCK_DB ||
      join(__dirname, '.mock-task-sync.sqlite'),
  );
  const server = createServer(createTaskSyncHandler(database));
  server.listen(port, '127.0.0.1', () => {
    console.log(
      `TaskFlow sync API listening on http://127.0.0.1:${
        server.address().port
      }`,
    );
  });
}

module.exports = { createTaskSyncHandler };
