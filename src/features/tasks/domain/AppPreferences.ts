import {
  CALENDAR_VIEWS,
  TASK_LISTS,
  TASK_PRIORITIES,
  TASK_REMINDERS,
  TASK_SORT_OPTIONS,
  WEEK_START_DAYS,
  type TaskSort,
  type WeekStartDay,
} from '../constants/taskConstants';

export const APPEARANCE_MODES = ['System', 'Light', 'Dark'] as const;
export const DEFAULT_TASK_LISTS = ['', ...TASK_LISTS] as const;
export const START_TABS = ['Tasks', 'Calendar', 'Stats', 'Settings'] as const;
export type StartTab = (typeof START_TABS)[number];

export type AppPreferences = {
  appearance: (typeof APPEARANCE_MODES)[number];
  startTab: StartTab;
  defaultPriority: (typeof TASK_PRIORITIES)[number];
  defaultList: (typeof DEFAULT_TASK_LISTS)[number];
  defaultReminder: (typeof TASK_REMINDERS)[number];
  defaultTaskSort: TaskSort;
  defaultCalendarView: (typeof CALENDAR_VIEWS)[number];
  weekStartsOn: WeekStartDay;
  remindersEnabled: boolean;
};

export const defaultPreferences: AppPreferences = {
  appearance: 'System',
  startTab: 'Tasks',
  defaultPriority: 'medium',
  defaultList: 'Personal',
  defaultReminder: 'None',
  defaultTaskSort: 'createdAt',
  defaultCalendarView: 'Month',
  weekStartsOn: 'Sunday',
  remindersEnabled: true,
};

const sortValues = TASK_SORT_OPTIONS.map(option => option.value);
const readOption = <Value extends string>(
  options: readonly Value[],
  value: unknown,
  fallback: Value,
) => options.find(option => option === value) ?? fallback;

export const readAppPreferences = (stored: string): AppPreferences => {
  const value: unknown = JSON.parse(stored);
  if (value === null || typeof value !== 'object') {
    return defaultPreferences;
  }
  const preferences = value as Partial<AppPreferences>;
  return {
    appearance: readOption(
      APPEARANCE_MODES,
      preferences.appearance,
      defaultPreferences.appearance,
    ),
    startTab: readOption(
      START_TABS,
      preferences.startTab,
      defaultPreferences.startTab,
    ),
    defaultPriority: readOption(
      TASK_PRIORITIES,
      preferences.defaultPriority,
      defaultPreferences.defaultPriority,
    ),
    defaultList: readOption(
      DEFAULT_TASK_LISTS,
      preferences.defaultList,
      defaultPreferences.defaultList,
    ),
    defaultReminder: readOption(
      TASK_REMINDERS,
      preferences.defaultReminder,
      defaultPreferences.defaultReminder,
    ),
    defaultTaskSort: readOption(
      sortValues,
      preferences.defaultTaskSort,
      defaultPreferences.defaultTaskSort,
    ),
    defaultCalendarView: readOption(
      CALENDAR_VIEWS,
      preferences.defaultCalendarView,
      defaultPreferences.defaultCalendarView,
    ),
    weekStartsOn: readOption(
      WEEK_START_DAYS,
      preferences.weekStartsOn,
      defaultPreferences.weekStartsOn,
    ),
    remindersEnabled:
      typeof preferences.remindersEnabled === 'boolean'
        ? preferences.remindersEnabled
        : defaultPreferences.remindersEnabled,
  };
};
