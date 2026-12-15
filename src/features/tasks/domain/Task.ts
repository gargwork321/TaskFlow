import type { TaskRecurrence } from './taskRecurrence';

export type TaskPriority = 'low' | 'medium' | 'high';

export type TaskSyncStatus = 'synced' | 'pending' | 'failed';

export interface Task {
  id: string;
  title: string;
  description?: string;
  priority: TaskPriority;
  isCompleted: boolean;
  completedAt?: string;
  dueDate?: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: TaskSyncStatus;
  list?: string;
  reminder?: string;
  recurrence?: TaskRecurrence;
  deletedAt?: string;
}

export type TaskSyncSnapshot =
  | Omit<Task, 'syncStatus' | 'deletedAt'>
  | { id: string; deletedAt: string };

export type TaskSyncRevision = { streamId: string; version: number };

export type TaskSyncPage = {
  streamId: string;
  nextCursor: number;
  hasMore: boolean;
  changes: { version: number; task: TaskSyncSnapshot }[];
};
