import { open } from '@op-engineering/op-sqlite';
import type { DB, Scalar, Transaction } from '@op-engineering/op-sqlite';
import type { Task } from '../domain/Task';
import {
  TASK_PRIORITIES,
  TASK_SYNC_STATUSES,
} from '../constants/taskConstants';
import {
  addTaskSyncRetrySchedule,
  completeTaskSyncOperation,
  createTaskSyncQueue,
  enqueueTaskSyncOperation,
  readReadyTaskSyncOperations,
  readTaskSyncSummary,
  requeueFailedTaskSyncOperations,
  saveTaskSyncFailure,
} from './taskSyncQueue';
import type { TaskSyncFailure, TaskSyncSummary } from './taskSyncQueue';

const DATABASE_NAME = 'taskflow.db';
const SCHEMA_VERSION = 3;

const syncStatusAfterEdit = `CASE WHEN EXISTS (
  SELECT 1 FROM task_sync_operations WHERE task_id = tasks.id AND status = 'failed'
) THEN 'failed' ELSE 'pending' END`;

let databasePromise: Promise<DB> | undefined;

const isTaskPriority = (value: string): value is Task['priority'] =>
  TASK_PRIORITIES.some(priority => priority === value);

const isTaskSyncStatus = (value: string): value is Task['syncStatus'] =>
  TASK_SYNC_STATUSES.some(status => status === value);

const taskFromRow = (row: Record<string, Scalar>): Task => {
  const {
    id,
    title,
    description,
    priority,
    is_completed: isCompleted,
    due_date: dueDate,
    created_at: createdAt,
    updated_at: updatedAt,
    sync_status: syncStatus,
    task_list: list,
    reminder,
    deleted_at: deletedAt,
  } = row;

  if (
    typeof id !== 'string' ||
    typeof title !== 'string' ||
    typeof priority !== 'string' ||
    !isTaskPriority(priority) ||
    (isCompleted !== 0 && isCompleted !== 1) ||
    typeof createdAt !== 'string' ||
    typeof updatedAt !== 'string' ||
    typeof syncStatus !== 'string' ||
    !isTaskSyncStatus(syncStatus) ||
    (description !== null && typeof description !== 'string') ||
    (dueDate !== null && typeof dueDate !== 'string') ||
    (list !== null && typeof list !== 'string') ||
    (reminder !== null && typeof reminder !== 'string') ||
    (deletedAt !== null && typeof deletedAt !== 'string')
  ) {
    throw new Error(
      `Invalid task row returned from SQLite for task ${String(id)}.`,
    );
  }

  return {
    id,
    title,
    priority,
    isCompleted: isCompleted === 1,
    createdAt,
    updatedAt,
    syncStatus,
    ...(description !== null && { description }),
    ...(dueDate !== null && { dueDate }),
    ...(list !== null && { list }),
    ...(reminder !== null && { reminder }),
    ...(deletedAt !== null && { deletedAt }),
  };
};

const taskValues = (task: Task): Scalar[] => [
  task.id,
  task.title,
  task.description ?? null,
  task.priority,
  task.isCompleted ? 1 : 0,
  task.dueDate ?? null,
  task.createdAt,
  task.updatedAt,
  task.syncStatus,
  task.list ?? null,
  task.reminder ?? null,
  task.deletedAt ?? null,
];

const insertTask = async (transaction: Transaction, task: Task) => {
  await transaction.execute(
    `INSERT INTO tasks (
      id, title, description, priority, is_completed, due_date, created_at,
      updated_at, sync_status, task_list, reminder, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    taskValues(task),
  );
};

const updateTaskAndEnqueue = async (transaction: Transaction, task: Task) => {
  const result = await transaction.execute(
    `UPDATE tasks SET
      title = ?, description = ?, priority = ?, is_completed = ?, due_date = ?,
      updated_at = ?, sync_status = ${syncStatusAfterEdit}, task_list = ?, reminder = ?
    WHERE id = ? AND deleted_at IS NULL
    RETURNING *`,
    [
      task.title,
      task.description ?? null,
      task.priority,
      task.isCompleted ? 1 : 0,
      task.dueDate ?? null,
      new Date().toISOString(),
      task.list ?? null,
      task.reminder ?? null,
      task.id,
    ],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error(
      `Could not update task ${task.id}. It may no longer exist.`,
    );
  }

  await enqueueTaskSyncOperation(transaction, {
    operationType: 'update',
    payload: taskFromRow(row),
  });
};

const createTaskTables = async (transaction: Transaction) => {
  await transaction.execute(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
      is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
      due_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      sync_status TEXT NOT NULL CHECK (sync_status IN ('synced', 'pending', 'failed')),
      task_list TEXT,
      reminder TEXT,
      deleted_at TEXT
    )
  `);
  await transaction.execute(
    'CREATE INDEX tasks_active_updated_at_idx ON tasks (deleted_at, updated_at)',
  );
  await transaction.execute(`
    CREATE TABLE app_metadata (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    )
  `);
};

const backfillSyncQueue = async (
  transaction: Transaction,
  seedTasks: Task[],
) => {
  const demoTasks = new Map(seedTasks.map(task => [task.id, task]));
  const result = await transaction.execute(
    'SELECT * FROM tasks ORDER BY updated_at, rowid',
  );

  for (const row of result.rows) {
    const task = taskFromRow(row);
    const demoTask = demoTasks.get(task.id);
    if (demoTask) {
      const savedValues = taskValues(task);
      if (
        taskValues(demoTask).every(
          (value, index) => value === savedValues[index],
        )
      ) {
        continue;
      }
    }

    if (task.syncStatus !== 'pending') {
      await transaction.execute(
        "UPDATE tasks SET sync_status = 'pending' WHERE id = ?",
        [task.id],
      );
    }

    // Version 1 had no remote API, so active tasks need their first create.
    const { id, deletedAt } = task;
    await enqueueTaskSyncOperation(
      transaction,
      deletedAt === undefined
        ? {
            operationType: 'create',
            payload: { ...task, syncStatus: 'pending' },
          }
        : { operationType: 'delete', payload: { id, deletedAt } },
    );
  }
};

const createDatabase = async (seedTasks: Task[]): Promise<DB> => {
  const database = open({ name: DATABASE_NAME });

  try {
    const versionResult = await database.execute('PRAGMA user_version');
    const version = Number(versionResult.rows[0]?.user_version ?? 0);
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `Task database version ${version} is newer than supported version ${SCHEMA_VERSION}.`,
      );
    }

    if (version < SCHEMA_VERSION) {
      await database.transaction(async transaction => {
        if (version === 0) {
          await createTaskTables(transaction);
        }
        if (version < 2) {
          await createTaskSyncQueue(transaction);
        }
        if (version === 1) {
          await backfillSyncQueue(transaction, seedTasks);
        }
        await addTaskSyncRetrySchedule(transaction);
        await transaction.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    }

    const seedResult = await database.execute(
      'SELECT value FROM app_metadata WHERE key = ?',
      ['demo_tasks_seeded'],
    );
    if (seedResult.rows.length === 0) {
      await database.transaction(async transaction => {
        for (const task of [...seedTasks].reverse()) {
          await insertTask(transaction, task);
        }
        await transaction.execute(
          'INSERT INTO app_metadata (key, value) VALUES (?, ?)',
          ['demo_tasks_seeded', 'true'],
        );
      });
    }

    return database;
  } catch (error) {
    database.close();
    throw error;
  }
};

const getDatabase = (seedTasks: Task[]) => {
  if (!databasePromise) {
    const pendingDatabase = createDatabase(seedTasks);
    databasePromise = pendingDatabase;
    pendingDatabase.catch(() => {
      if (databasePromise === pendingDatabase) {
        databasePromise = undefined;
      }
    });
  }
  return databasePromise;
};

export type TaskListSnapshot = {
  tasks: Task[];
  sync: TaskSyncSummary;
};

const loadTaskList = async (database: DB): Promise<TaskListSnapshot> => {
  let snapshot!: TaskListSnapshot;
  await database.transaction(async transaction => {
    const result = await transaction.execute(
      `SELECT * FROM tasks
       WHERE deleted_at IS NULL
       ORDER BY rowid DESC`,
    );
    snapshot = {
      tasks: result.rows.map(taskFromRow),
      sync: await readTaskSyncSummary(transaction),
    };
  });
  return snapshot;
};

export const initializeTasksDatabase = async (
  initialTasks: Task[],
): Promise<TaskListSnapshot> => loadTaskList(await getDatabase(initialTasks));

const requireDatabase = async (): Promise<DB> => {
  if (!databasePromise) {
    throw new Error('The task database has not been initialized.');
  }
  return databasePromise;
};

export const getTaskList = async (): Promise<TaskListSnapshot> =>
  loadTaskList(await requireDatabase());

export const listReadyTaskSyncOperations = async (now: number) =>
  readReadyTaskSyncOperations(await requireDatabase(), now);

export const acknowledgeTaskSyncOperation = async (
  operationId: string,
): Promise<void> =>
  completeTaskSyncOperation(await requireDatabase(), operationId);

export const recordTaskSyncFailure = async (
  operationId: string,
  failure: TaskSyncFailure,
): Promise<void> =>
  saveTaskSyncFailure(await requireDatabase(), operationId, failure);

export const retryFailedTaskSync = async (): Promise<void> =>
  requeueFailedTaskSyncOperations(await requireDatabase());

export const createTask = async (task: Task): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    const createdTask: Task = { ...task, syncStatus: 'pending' };
    await insertTask(transaction, createdTask);
    await enqueueTaskSyncOperation(transaction, {
      operationType: 'create',
      payload: createdTask,
    });
  });
};

export const saveTask = async (task: Task): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    await updateTaskAndEnqueue(transaction, task);
  });
};

export const updateTaskFields = async (
  taskId: string,
  updates: Partial<Task>,
): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    const result = await transaction.execute(
      'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL',
      [taskId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(`Could not find task ${taskId} to update.`);
    }

    const task = taskFromRow(row);
    await updateTaskAndEnqueue(transaction, {
      ...task,
      ...updates,
      id: task.id,
    });
  });
};

export const deleteTask = async (taskId: string): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    const now = new Date().toISOString();
    const result = await transaction.execute(
      `UPDATE tasks
       SET deleted_at = ?, updated_at = ?, sync_status = ${syncStatusAfterEdit}
       WHERE id = ? AND deleted_at IS NULL`,
      [now, now, taskId],
    );
    if (result.rowsAffected !== 1) {
      throw new Error(
        `Could not delete task ${taskId}; it may no longer exist.`,
      );
    }
    await enqueueTaskSyncOperation(transaction, {
      operationType: 'delete',
      payload: { id: taskId, deletedAt: now },
    });
  });
};
