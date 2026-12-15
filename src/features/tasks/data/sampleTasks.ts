import {
  TASK_PRIORITIES,
  TASK_SYNC_STATUSES,
} from '../constants/taskConstants';
import type { Task, TaskPriority, TaskSyncStatus } from '../domain/Task';
import dummyTasks from './dummyTasks.json';

const isTaskPriority = (value: string): value is TaskPriority =>
  TASK_PRIORITIES.some(priority => priority === value);
const isSyncStatus = (value: string): value is TaskSyncStatus =>
  TASK_SYNC_STATUSES.some(status => status === value);

export const sampleTasks: Task[] = dummyTasks.map(task => {
  if (!isTaskPriority(task.priority) || !isSyncStatus(task.syncStatus)) {
    throw new Error(`Invalid task data for ${task.id}`);
  }

  return {
    ...task,
    priority: task.priority,
    syncStatus: task.syncStatus,
  };
});
