import type { DB, Scalar, Transaction } from '@op-engineering/op-sqlite';
import type { Task } from '../domain/Task';

type TaskSyncChange =
  | { operationType: 'create' | 'update'; payload: Task }
  | { operationType: 'delete'; payload: { id: string; deletedAt: string } };

export type PendingTaskSyncOperation = {
  operationId: string;
  taskId: string;
  operationType: TaskSyncChange['operationType'];
  payloadJson: string;
  createdAt: string;
  retryCount: number;
  lastError: string | null;
};

export type TaskSyncFailure = {
  message: string;
  retryAt?: number;
};

export type TaskSyncSummary = {
  pending: number;
  failed: number;
  retrying: number;
};

export const createTaskSyncQueue = async (transaction: Transaction) => {
  await transaction.execute(`
    CREATE TABLE task_sync_operations (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL UNIQUE,
      task_id TEXT NOT NULL,
      operation_type TEXT NOT NULL CHECK (operation_type IN ('create', 'update', 'delete')),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'failed')),
      retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
      last_error TEXT
    )
  `);
  await transaction.execute(
    'CREATE INDEX task_sync_pending_idx ON task_sync_operations (status, sequence)',
  );
};

export const addTaskSyncRetrySchedule = async (transaction: Transaction) => {
  await transaction.execute(
    'ALTER TABLE task_sync_operations ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0',
  );
  await transaction.execute(
    'CREATE INDEX task_sync_order_idx ON task_sync_operations (task_id, sequence)',
  );
};

export const recoverInterruptedTaskSync = async (database: DB) => {
  await database.execute(
    "UPDATE task_sync_operations SET status = 'pending' WHERE status = 'processing'",
  );
};

export const enqueueTaskSyncOperation = async (
  transaction: Transaction,
  change: TaskSyncChange,
) => {
  const { operationType, payload } = change;
  const createdAt =
    operationType === 'delete' ? payload.deletedAt : payload.updatedAt;

  await transaction.execute(
    `INSERT INTO task_sync_operations (
      operation_id, task_id, operation_type, payload, created_at
    ) VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?)`,
    [payload.id, operationType, JSON.stringify(payload), createdAt],
  );
};

const operationFromRow = (
  row: Record<string, Scalar>,
): PendingTaskSyncOperation => {
  const {
    operation_id: operationId,
    task_id: taskId,
    operation_type: operationType,
    payload: payloadJson,
    created_at: createdAt,
    retry_count: retryCount,
    last_error: lastError,
  } = row;

  if (
    typeof operationId !== 'string' ||
    typeof taskId !== 'string' ||
    (operationType !== 'create' &&
      operationType !== 'update' &&
      operationType !== 'delete') ||
    typeof payloadJson !== 'string' ||
    typeof createdAt !== 'string' ||
    typeof retryCount !== 'number' ||
    !Number.isInteger(retryCount) ||
    retryCount < 0 ||
    (lastError !== null && typeof lastError !== 'string')
  ) {
    throw new Error('Invalid task sync operation returned from SQLite.');
  }

  return {
    operationId,
    taskId,
    operationType,
    payloadJson,
    createdAt,
    retryCount,
    lastError,
  };
};

export const readReadyTaskSyncOperations = async (
  database: DB,
  now: number,
): Promise<PendingTaskSyncOperation[]> => {
  let operations: PendingTaskSyncOperation[] = [];
  // Wait for other transactions on this connection before reading the queue.
  await database.transaction(async transaction => {
    const result = await transaction.execute(
      `SELECT queued.* FROM task_sync_operations AS queued
       WHERE queued.status = 'pending' AND queued.next_attempt_at <= ?
         AND NOT EXISTS (
           SELECT 1 FROM task_sync_operations AS earlier
           WHERE earlier.task_id = queued.task_id
             AND earlier.sequence < queued.sequence
             AND (earlier.status <> 'pending' OR earlier.next_attempt_at > ?)
         )
       ORDER BY queued.sequence`,
      [now, now],
    );
    operations = result.rows.map(operationFromRow);
  });
  return operations;
};

export const saveTaskSyncFailure = async (
  database: DB,
  operationId: string,
  { message, retryAt }: TaskSyncFailure,
): Promise<void> => {
  await database.transaction(async transaction => {
    const status = retryAt === undefined ? 'failed' : 'pending';
    const result = await transaction.execute(
      `UPDATE task_sync_operations
       SET retry_count = retry_count + 1, last_error = ?,
           status = ?, next_attempt_at = ?
       WHERE operation_id = ? AND status = 'pending'
       RETURNING task_id`,
      [message, status, retryAt ?? 0, operationId],
    );

    const operation = result.rows[0];
    if (operation && status === 'failed') {
      await transaction.execute(
        "UPDATE tasks SET sync_status = 'failed' WHERE id = ?",
        [operation.task_id],
      );
    }
  });
};

export const readTaskSyncSummary = async (
  transaction: Transaction,
): Promise<TaskSyncSummary> => {
  const result = await transaction.execute(`
    SELECT COUNT(CASE WHEN status <> 'failed' THEN 1 END) AS pending,
           COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
           COUNT(CASE WHEN status = 'pending' AND next_attempt_at > 0 THEN 1 END) AS retrying
    FROM task_sync_operations
  `);
  const { pending, failed, retrying } = result.rows[0];
  if (
    typeof pending !== 'number' ||
    typeof failed !== 'number' ||
    typeof retrying !== 'number'
  ) {
    throw new Error('Could not read the task sync summary.');
  }
  return { pending, failed, retrying };
};

export const requeueFailedTaskSyncOperations = async (database: DB) => {
  await database.transaction(async transaction => {
    await transaction.execute(
      `UPDATE tasks SET sync_status = 'pending'
       WHERE id IN (SELECT task_id FROM task_sync_operations WHERE status = 'failed')`,
    );
    await transaction.execute(
      `UPDATE task_sync_operations SET status = 'pending', next_attempt_at = 0
       WHERE status = 'failed'`,
    );
  });
};

export const completeTaskSyncOperation = async (
  transaction: Transaction,
  operationId: string,
): Promise<string | undefined> => {
  const result = await transaction.execute(
    `DELETE FROM task_sync_operations
     WHERE operation_id = ? AND status = 'pending'
     RETURNING task_id`,
    [operationId],
  );
  const taskId = result.rows[0]?.task_id;
  if (typeof taskId !== 'string') {
    return;
  }

  const remaining = await transaction.execute(
    'SELECT 1 FROM task_sync_operations WHERE task_id = ? LIMIT 1',
    [taskId],
  );
  return remaining.rows.length === 0 ? taskId : undefined;
};
