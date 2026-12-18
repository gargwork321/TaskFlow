import type { TaskPriority, TaskSyncStatus } from '../domain/Task';
import { APP_COLORS } from '../../../shared/constants/appConstants';

export const TASK_PRIORITIES = [
  'low',
  'medium',
  'high',
] as const satisfies readonly TaskPriority[];

export const TASK_PRIORITY_COLORS: Record<TaskPriority, string> = {
  low: '#10A875',
  medium: APP_COLORS.warning,
  high: APP_COLORS.danger,
};

export const TASK_SYNC_STATUSES = [
  'synced',
  'pending',
  'failed',
] as const satisfies readonly TaskSyncStatus[];

export const TASK_SYNC_STATUS_LABELS: Record<TaskSyncStatus, string> = {
  synced: 'Synced',
  pending: 'Pending',
  failed: 'Failed',
};

export const TASK_LISTS = ['Personal', 'Work', 'Shopping'] as const;

export const TASK_ALARM_REMINDER = 'Alarm at due time';

export const TASK_REMINDERS = [
  'None',
  'At due time',
  TASK_ALARM_REMINDER,
  '15 minutes before',
  '1 hour before',
] as const;

export const TASK_FILTERS = ['All', 'Active', 'Completed'] as const;

export const TASK_SORT_OPTIONS = [
  { value: 'createdAt', label: 'Newest first' },
  { value: 'dueDate', label: 'Earliest due date' },
  { value: 'priority', label: 'Highest priority' },
] as const;
export type TaskSort = (typeof TASK_SORT_OPTIONS)[number]['value'];

export const CALENDAR_VIEWS = ['Month', 'Week'] as const;
export const WEEK_START_DAYS = ['Sunday', 'Monday'] as const;
export type WeekStartDay = (typeof WEEK_START_DAYS)[number];

export const TASK_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const mondayFirst = [...TASK_WEEKDAYS.slice(1), TASK_WEEKDAYS[0]];

export const getCalendarWeek = (start: WeekStartDay) => {
  const offset = start === 'Monday' ? 1 : 0;
  return {
    weekdays: offset ? mondayFirst : TASK_WEEKDAYS,
    weekdayIndex: (date: Date) => (date.getDay() - offset + 7) % 7,
  };
};

export const TASK_CLOCK_HOURS = Array.from(
  { length: 12 },
  (_, index) => index + 1,
);

export const TASK_CLOCK_MINUTES = Array.from(
  { length: 60 },
  (_, index) => index,
);

export const DEFAULT_TASK_DUE_TIME = '12:00';
