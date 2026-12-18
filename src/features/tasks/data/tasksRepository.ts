import {
  defaultPreferences,
  readAppPreferences,
  type AppPreferences,
} from '../domain/AppPreferences';
import { sampleTasks } from './sampleTasks';
import { isTaskRecurrence, recurrenceDate } from '../domain/taskRecurrence';
import { open } from '@op-engineering/op-sqlite';
import type { DB, Scalar, Transaction } from '@op-engineering/op-sqlite';
import type {
  Task,
  TaskSyncPage,
  TaskSyncRevision,
  TaskSyncSnapshot,
} from '../domain/Task';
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
  recoverInterruptedTaskSync,
  requeueFailedTaskSyncOperations,
  saveTaskSyncFailure,
} from './taskSyncQueue';
import type { TaskSyncFailure, TaskSyncSummary } from './taskSyncQueue';

const DATABASE_NAME = 'taskflow.db';
const SCHEMA_VERSION = 6;
const onboardingKey = 'onboarding_pending';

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
    completed_at: completedAt,
    due_date: dueDate,
    created_at: createdAt,
    updated_at: updatedAt,
    sync_status: syncStatus,
    task_list: list,
    reminder,
    recurrence: recurrenceJson,
    deleted_at: deletedAt,
  } = row;

  if (
    typeof id !== 'string' ||
    typeof title !== 'string' ||
    typeof priority !== 'string' ||
    !isTaskPriority(priority) ||
    (isCompleted !== 0 && isCompleted !== 1) ||
    (completedAt !== null && typeof completedAt !== 'string') ||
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

  const recurrence: unknown =
    typeof recurrenceJson === 'string' ? JSON.parse(recurrenceJson) : undefined;
  if (recurrence !== undefined && !isTaskRecurrence(recurrence)) {
    throw new Error(`Invalid recurrence for task ${id}.`);
  }

  return {
    id,
    title,
    priority,
    isCompleted: isCompleted === 1,
    ...(isCompleted === 1 && completedAt !== null && { completedAt }),
    createdAt,
    updatedAt,
    syncStatus,
    ...(description !== null && { description }),
    ...(dueDate !== null && { dueDate }),
    ...(list !== null && { list }),
    ...(reminder !== null && { reminder }),
    ...(recurrence !== undefined && { recurrence }),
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
  task.recurrence ? JSON.stringify(task.recurrence) : null,
  task.isCompleted ? task.completedAt ?? null : null,
];

const insertTaskSql = `INSERT INTO tasks (
      id, title, description, priority, is_completed, due_date, created_at,
      updated_at, sync_status, task_list, reminder, deleted_at, recurrence, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const insertTask = async (transaction: Transaction, task: Task) => {
  await transaction.execute(insertTaskSql, taskValues(task));
};

const updateTaskAndEnqueue = async (transaction: Transaction, task: Task) => {
  const now = new Date().toISOString();
  const isCompleted = Number(task.isCompleted);
  const result = await transaction.execute(
    `UPDATE tasks SET
      title = ?, description = ?, priority = ?, is_completed = ?, due_date = ?,
      completed_at = CASE WHEN ? = 0 THEN NULL WHEN is_completed = 0 THEN ? ELSE completed_at END,
      updated_at = ?, sync_status = ${syncStatusAfterEdit}, task_list = ?, reminder = ?, recurrence = ?
    WHERE id = ? AND deleted_at IS NULL
    RETURNING *`,
    [
      task.title,
      task.description ?? null,
      task.priority,
      isCompleted,
      task.dueDate ?? null,
      isCompleted,
      now,
      now,
      task.list ?? null,
      task.reminder ?? null,
      task.recurrence ? JSON.stringify(task.recurrence) : null,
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

const createTaskSyncFeed = async (transaction: Transaction) => {
  await transaction.execute(`
    CREATE TABLE task_sync_feed (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      stream_id TEXT NOT NULL,
      cursor INTEGER NOT NULL
    )
  `);
  await transaction.execute(`
    CREATE TABLE task_sync_versions (
      task_id TEXT PRIMARY KEY NOT NULL,
      version INTEGER NOT NULL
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

const createDatabase = async (seedTasks?: Task[]): Promise<DB> => {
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
          await transaction.execute(
            'INSERT INTO app_metadata (key, value) VALUES (?, ?)',
            [onboardingKey, 'true'],
          );
        }
        if (version < 2) {
          await createTaskSyncQueue(transaction);
        }
        if (version < 5) {
          await transaction.execute(
            'ALTER TABLE tasks ADD COLUMN recurrence TEXT',
          );
        }
        await transaction.execute(
          'ALTER TABLE tasks ADD COLUMN completed_at TEXT',
        );
        if (version === 1) {
          await backfillSyncQueue(transaction, seedTasks ?? sampleTasks);
        }
        if (version < 3) {
          await addTaskSyncRetrySchedule(transaction);
        }
        if (version < 4) {
          await createTaskSyncFeed(transaction);
        }
        await transaction.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    }

    await recoverInterruptedTaskSync(database);

    const seedResult = await database.execute(
      'SELECT value FROM app_metadata WHERE key = ?',
      ['demo_tasks_seeded'],
    );
    if (seedResult.rows.length === 0) {
      await database.transaction(async transaction => {
        for (const task of [...(seedTasks ?? [])].reverse()) {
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

const getDatabase = (seedTasks?: Task[]) => {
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
  initialTasks?: Task[],
): Promise<TaskListSnapshot> => loadTaskList(await getDatabase(initialTasks));

export const isOnboardingPending = async (): Promise<boolean> => {
  const database = await getDatabase();
  const { rows } = await database.execute(
    'SELECT value FROM app_metadata WHERE key = ?',
    [onboardingKey],
  );
  return rows[0]?.value === 'true';
};

export const completeOnboarding = async (): Promise<void> => {
  const database = await getDatabase();
  await database.execute('DELETE FROM app_metadata WHERE key = ?', [
    onboardingKey,
  ]);
};

const requireDatabase = async (): Promise<DB> => {
  if (!databasePromise) {
    throw new Error('The task database has not been initialized.');
  }
  return databasePromise;
};

const preferencesKey = 'app_preferences';

export const getAppPreferences = async (): Promise<AppPreferences> => {
  const database = await getDatabase();
  const { rows } = await database.execute(
    'SELECT value FROM app_metadata WHERE key = ?',
    [preferencesKey],
  );
  const value = rows[0]?.value;
  return typeof value === 'string'
    ? readAppPreferences(value)
    : defaultPreferences;
};

export const saveAppPreferences = async (preferences: AppPreferences) => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    await transaction.execute(
      `INSERT INTO app_metadata (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [preferencesKey, JSON.stringify(preferences)],
    );
  });
};

export const getTaskList = async (): Promise<TaskListSnapshot> =>
  loadTaskList(await requireDatabase());

export const listReadyTaskSyncOperations = async (now: number) =>
  readReadyTaskSyncOperations(await requireDatabase(), now);

const readSyncFeed = async (connection: DB | Transaction) => {
  const result = await connection.execute(
    'SELECT stream_id, cursor FROM task_sync_feed WHERE singleton = 1',
  );
  const row = result.rows[0];
  if (!row) {
    return { streamId: null, cursor: 0 };
  }
  if (typeof row.stream_id !== 'string' || typeof row.cursor !== 'number') {
    throw new Error('Invalid task sync feed cursor.');
  }
  return { streamId: row.stream_id, cursor: row.cursor };
};

export const getTaskSyncCursor = async () =>
  readSyncFeed(await requireDatabase());

const selectSyncStream = async (transaction: Transaction, streamId: string) => {
  const feed = await readSyncFeed(transaction);
  if (feed.streamId === streamId) {
    return feed.cursor;
  }
  await transaction.execute('DELETE FROM task_sync_versions');
  await transaction.execute(
    `INSERT INTO task_sync_feed VALUES (1, ?, 0)
     ON CONFLICT(singleton) DO UPDATE SET stream_id = excluded.stream_id, cursor = 0`,
    [streamId],
  );
  return 0;
};

const applySyncSnapshot = async (
  transaction: Transaction,
  snapshot: TaskSyncSnapshot,
  version?: number,
  acceptEqualVersion = false,
): Promise<boolean> => {
  if (version !== undefined) {
    const result = await transaction.execute(
      `INSERT INTO task_sync_versions (task_id, version) VALUES (?, ?)
       ON CONFLICT(task_id) DO UPDATE SET version = excluded.version
       WHERE excluded.version > task_sync_versions.version
          OR (? = 1 AND excluded.version = task_sync_versions.version)
       RETURNING version`,
      [snapshot.id, version, Number(acceptEqualVersion)],
    );
    if (result.rows.length === 0) {
      return false;
    }
  }

  if ('deletedAt' in snapshot) {
    const result = await transaction.execute(
      "UPDATE tasks SET deleted_at = ?, updated_at = ?, sync_status = 'synced' WHERE id = ?",
      [snapshot.deletedAt, snapshot.deletedAt, snapshot.id],
    );
    return result.rowsAffected > 0;
  }

  await transaction.execute(
    `${insertTaskSql}
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
       priority = excluded.priority, is_completed = excluded.is_completed, due_date = excluded.due_date,
       created_at = excluded.created_at, updated_at = excluded.updated_at, sync_status = excluded.sync_status,
       task_list = excluded.task_list, reminder = excluded.reminder,
       deleted_at = excluded.deleted_at, recurrence = excluded.recurrence,
       completed_at = excluded.completed_at`,
    taskValues({ ...snapshot, syncStatus: 'synced' }),
  );
  return true;
};

export const applyTaskSyncPage = async (
  page: TaskSyncPage,
): Promise<boolean> => {
  const database = await requireDatabase();
  let changed = false;
  await database.transaction(async transaction => {
    const cursor = await selectSyncStream(transaction, page.streamId);
    for (const { version, task } of page.changes) {
      if (version <= cursor) {
        continue;
      }
      const queued = await transaction.execute(
        'SELECT 1 FROM task_sync_operations WHERE task_id = ? LIMIT 1',
        [task.id],
      );
      if (queued.rows.length === 0) {
        changed =
          (await applySyncSnapshot(transaction, task, version)) || changed;
      }
      // The final pending upload receives the server's current snapshot.
    }
    if (page.nextCursor > cursor) {
      await transaction.execute(
        'UPDATE task_sync_feed SET cursor = ? WHERE singleton = 1',
        [page.nextCursor],
      );
    }
  });
  return changed;
};

export const acknowledgeTaskSyncOperation = async (
  operationId: string,
  snapshot?: TaskSyncSnapshot,
  revision?: TaskSyncRevision,
): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    const taskId = await completeTaskSyncOperation(transaction, operationId);
    // Keep the local view while any later operation for this task is queued.
    if (taskId === undefined) {
      return;
    }

    if (!snapshot) {
      await transaction.execute(
        "UPDATE tasks SET sync_status = 'synced' WHERE id = ? AND sync_status = 'pending'",
        [taskId],
      );
      return;
    }

    if (snapshot.id !== taskId) {
      throw new Error(
        'The sync snapshot does not match the acknowledged task.',
      );
    }

    if (revision) {
      await selectSyncStream(transaction, revision.streamId);
    }
    await applySyncSnapshot(transaction, snapshot, revision?.version, true);
    await transaction.execute(
      "UPDATE tasks SET sync_status = 'synced' WHERE id = ? AND sync_status = 'pending'",
      [taskId],
    );
  });
};

export const recordTaskSyncFailure = async (
  operationId: string,
  failure: TaskSyncFailure,
): Promise<void> =>
  saveTaskSyncFailure(await requireDatabase(), operationId, failure);

export const retryFailedTaskSync = async (): Promise<void> =>
  requeueFailedTaskSyncOperations(await requireDatabase());

export const generateTaskId = async (): Promise<string> => {
  const database = await requireDatabase();
  const { rows } = await database.execute(
    "SELECT 'task-' || lower(hex(randomblob(16))) AS id",
  );
  const id = rows[0]?.id;
  if (typeof id !== 'string') {
    throw new Error('Could not generate a task ID.');
  }
  return id;
};

export const createTask = async (task: Task): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    const createdTask: Task = {
      ...task,
      completedAt: task.isCompleted
        ? task.completedAt ?? new Date().toISOString()
        : undefined,
      syncStatus: 'pending',
    };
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
    const updated = { ...task, ...updates, id: task.id };
    const due = new Date(task.dueDate ?? '');
    if (
      updates.isCompleted === true &&
      !task.isCompleted &&
      task.recurrence &&
      !Number.isNaN(due.getTime())
    ) {
      const recurrence = {
        ...task.recurrence,
        occurrence: task.recurrence.occurrence + 1,
      };
      const now = new Date().toISOString();
      const next: Task = {
        ...updated,
        id: `repeat-${recurrence.seriesId}-${recurrence.occurrence}`,
        isCompleted: false,
        completedAt: undefined,
        dueDate: recurrenceDate(due, recurrence, 1).toISOString(),
        createdAt: now,
        updatedAt: now,
        syncStatus: 'pending',
        recurrence,
      };
      await updateTaskAndEnqueue(transaction, {
        ...updated,
        recurrence: undefined,
      });
      const inserted = await transaction.execute(
        `${insertTaskSql} ON CONFLICT(id) DO NOTHING`,
        taskValues(next),
      );
      if (inserted.rowsAffected === 1) {
        await enqueueTaskSyncOperation(transaction, {
          operationType: 'create',
          payload: next,
        });
      }
    } else {
      await updateTaskAndEnqueue(transaction, updated);
    }
  });
};

const deleteTasks = async (
  target: { taskId: string } | 'all',
): Promise<void> => {
  const database = await requireDatabase();
  await database.transaction(async transaction => {
    const deletedAt = new Date().toISOString();
    const { rows } = await transaction.execute(
      `UPDATE tasks
       SET deleted_at = ?, updated_at = ?, sync_status = ${syncStatusAfterEdit}
       WHERE deleted_at IS NULL ${target === 'all' ? '' : 'AND id = ?'}
       RETURNING id`,
      target === 'all'
        ? [deletedAt, deletedAt]
        : [deletedAt, deletedAt, target.taskId],
    );
    if (target !== 'all' && rows.length !== 1) {
      throw new Error(
        `Could not delete task ${target.taskId}; it may no longer exist.`,
      );
    }
    for (const { id } of rows) {
      if (typeof id !== 'string') {
        throw new Error('Invalid task ID returned from SQLite.');
      }
      await enqueueTaskSyncOperation(transaction, {
        operationType: 'delete',
        payload: { id, deletedAt },
      });
    }
  });
};

export const deleteTask = (taskId: string): Promise<void> =>
  deleteTasks({ taskId });

export const deleteAllTasks = (): Promise<void> => deleteTasks('all');
