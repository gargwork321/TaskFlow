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

export const readPendingTaskSyncOperations = async (
  database: DB,
): Promise<PendingTaskSyncOperation[]> => {
  let operations: PendingTaskSyncOperation[] = [];
  // Wait for other transactions on this connection before reading the queue.
  await database.transaction(async transaction => {
    const result = await transaction.execute(
      `SELECT * FROM task_sync_operations
       WHERE status = 'pending'
       ORDER BY sequence`,
    );
    operations = result.rows.map(operationFromRow);
  });
  return operations;
};

export const completeTaskSyncOperation = async (
  database: DB,
  operationId: string,
): Promise<void> => {
  await database.transaction(async transaction => {
    const result = await transaction.execute(
      `DELETE FROM task_sync_operations
       WHERE operation_id = ? AND status = 'pending'
       RETURNING task_id`,
      [operationId],
    );
    const operation = result.rows[0];
    if (!operation) {
      return;
    }

    await transaction.execute(
      `UPDATE tasks
       SET sync_status = 'synced'
       WHERE id = ? AND sync_status = 'pending'
         AND NOT EXISTS (
           SELECT 1 FROM task_sync_operations WHERE task_id = tasks.id
         )`,
      [operation.task_id],
    );
  });
};
