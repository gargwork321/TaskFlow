/* eslint-env node, es2020 */

const { createServer } = require('node:http');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const port = Number(process.env.TASKFLOW_MOCK_PORT || 3001);
const maxBodyBytes = 64 * 1024;
const database = new DatabaseSync(
  process.env.TASKFLOW_MOCK_DB || join(__dirname, '.mock-task-sync.sqlite'),
);

database.exec(`
  CREATE TABLE IF NOT EXISTS remote_tasks (
    task_id TEXT PRIMARY KEY NOT NULL,
    snapshot TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS applied_operations (
    operation_id TEXT PRIMARY KEY NOT NULL
  );
`);

const recordOperation = database.prepare(
  'INSERT INTO applied_operations (operation_id) VALUES (?) ON CONFLICT DO NOTHING',
);
const saveTask = database.prepare(`
  INSERT INTO remote_tasks (task_id, snapshot) VALUES (?, ?)
  ON CONFLICT (task_id) DO UPDATE SET snapshot = excluded.snapshot
`);
const deleteTask = database.prepare(
  'DELETE FROM remote_tasks WHERE task_id = ?',
);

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

  return (
    (operationType === 'create' || operationType === 'update') &&
    typeof payload.title === 'string' &&
    payload.title.trim().length > 0 &&
    ['low', 'medium', 'high'].includes(payload.priority) &&
    typeof payload.isCompleted === 'boolean' &&
    isTimestamp(payload.createdAt) &&
    isTimestamp(payload.updatedAt)
  );
}

function applyTaskOperation({ operationId, taskId, operationType, payload }) {
  database.exec('BEGIN IMMEDIATE');
  try {
    if (recordOperation.run(operationId).changes === 1) {
      if (operationType === 'delete') {
        deleteTask.run(taskId);
      } else {
        const snapshot = { ...payload };
        delete snapshot.syncStatus;
        saveTask.run(taskId, JSON.stringify(snapshot));
      }
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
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
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/task-operations') {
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

  try {
    applyTaskOperation(operation);
    respond(response, 200, { operationId: operation.operationId });
  } catch {
    respond(response, 500, { error: 'Could not apply the task operation.' });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(
    `TaskFlow mock API listening on http://127.0.0.1:${server.address().port}`,
  );
});
