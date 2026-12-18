/**
 * @format
 */

import React from 'react';
import {
  Alert,
  FlatList,
  Linking,
  Modal,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
} from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Dropdown } from 'react-native-element-dropdown';
import App from '../App';
import {
  completeOnboarding,
  createTask,
  deleteAllTasks,
  deleteTask,
  generateTaskId,
  getAppPreferences,
  getTaskList,
  initializeTasksDatabase,
  isOnboardingPending,
  retryFailedTaskSync,
  saveAppPreferences,
  saveTask,
  updateTaskFields,
} from '../src/features/tasks/data/tasksRepository';
import {
  defaultPreferences,
  type AppPreferences,
} from '../src/features/tasks/domain/AppPreferences';
import type { Task } from '../src/features/tasks/domain/Task';
import { useTaskSync } from '../src/features/tasks/sync/useTaskSync';
import {
  getTaskReminderPermission,
  syncTaskReminders,
} from '../src/features/tasks/reminders/taskReminders';
import { darkTheme } from '../src/shared/theme/darkTheme';

jest.mock('../src/features/tasks/data/tasksRepository', () => ({
  completeOnboarding: jest.fn(),
  initializeTasksDatabase: jest.fn(),
  isOnboardingPending: jest.fn(),
  getAppPreferences: jest.fn(),
  saveAppPreferences: jest.fn(),
  retryFailedTaskSync: jest.fn(),
  getTaskList: jest.fn(),
  createTask: jest.fn(),
  generateTaskId: jest.fn(),
  saveTask: jest.fn(),
  deleteAllTasks: jest.fn(),
  deleteTask: jest.fn(),
  updateTaskFields: jest.fn(),
}));

jest.mock('../src/features/tasks/reminders/taskReminders', () => ({
  syncTaskReminders: jest.fn(),
  askForTaskReminderPermission: jest.fn(),
  getTaskReminderPermission: jest.fn(),
}));

jest.mock('../src/features/tasks/sync/useTaskSync', () => ({
  useTaskSync: jest.fn(),
}));

const activeTask: Task = {
  id: 'active',
  title: 'Pack suitcase',
  description: 'Bring a wool coat',
  priority: 'medium',
  isCompleted: false,
  dueDate: '2026-12-10T09:00:00.000Z',
  createdAt: '2026-12-07T12:00:00.000Z',
  updatedAt: '2026-12-09T12:00:00.000Z',
  syncStatus: 'pending',
};
const completedTask: Task = {
  ...activeTask,
  id: 'completed',
  title: 'Buy train ticket',
  description: 'Book a seat',
  priority: 'high',
  isCompleted: true,
  dueDate: '2026-12-10T08:00:00.000-02:00',
  createdAt: '2026-12-09T12:00:00.000Z',
};
const lowPriorityTask: Task = {
  ...activeTask,
  id: 'low-priority',
  title: 'Pack a travel blanket',
  description: 'Bring a wool blanket',
  priority: 'low',
  dueDate: undefined,
  createdAt: '2026-12-08T12:00:00.000Z',
};

let renderer: ReactTestRenderer.ReactTestRenderer;
let tasks: Task[];
let savedPreferences: AppPreferences;
const requestSync = jest.fn();
const taskSync = {
  connectionStatus: 'online',
  syncingTaskId: null,
  syncUnavailable: false,
  requestSync,
} satisfies ReturnType<typeof useTaskSync>;
const snapshot = () => ({
  tasks,
  sync: { pending: 0, failed: 0, retrying: 0 },
});

const shows = (message: string) =>
  renderer.root
    .findAllByType(Text)
    .some(node => node.props.children === message);

const press = async (label: string, role = 'button') => {
  const button = renderer.root.findAll(
    node =>
      (node.props.accessibilityRole === role || node.props.role === role) &&
      typeof node.props.onPress === 'function' &&
      (node.props.accessibilityLabel === label ||
        node.findAllByType(Text).some(text => text.props.children === label)),
  )[0];
  if (!button) {
    throw new Error(`The ${role} "${label}" was not rendered.`);
  }
  await act(async () => {
    await button.props.onPress();
  });
};

const typeText = async (label: string, value: string) => {
  const input = renderer.root
    .findAllByType(TextInput)
    .find(node => node.props.accessibilityLabel === label);
  if (!input) {
    throw new Error(`Input "${label}" was not rendered.`);
  }
  await act(async () => {
    input.props.onChangeText(value);
  });
};

const getTaskListView = () => {
  const list = renderer.root
    .findAllByType(FlatList)
    .find(node => node.props.refreshControl);
  if (!list) {
    throw new Error('The task list was not rendered.');
  }
  return list;
};

const visibleTaskIds = () =>
  getTaskListView().props.data.map((task: Task) => task.id);

beforeEach(async () => {
  jest.clearAllMocks();
  let nextTaskId = 0;
  jest
    .mocked(generateTaskId)
    .mockImplementation(async () => `generated-${++nextTaskId}`);
  savedPreferences = defaultPreferences;
  jest
    .mocked(getAppPreferences)
    .mockImplementation(async () => savedPreferences);
  jest.mocked(saveAppPreferences).mockImplementation(async preferences => {
    savedPreferences = preferences;
  });
  tasks = [activeTask, completedTask, lowPriorityTask];
  jest
    .mocked(initializeTasksDatabase)
    .mockImplementation(async () => snapshot());
  jest.mocked(getTaskList).mockImplementation(async () => snapshot());
  jest.mocked(isOnboardingPending).mockResolvedValue(false);
  jest.mocked(completeOnboarding).mockResolvedValue(undefined);
  jest.mocked(useTaskSync).mockReturnValue(taskSync);
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  jest.restoreAllMocks();
});

test('walks a first-time user through the slides and opens an empty task list', async () => {
  tasks = [];
  jest.mocked(isOnboardingPending).mockResolvedValue(true);
  jest.mocked(completeOnboarding).mockImplementation(async () => {
    jest.mocked(isOnboardingPending).mockResolvedValue(false);
  });
  jest.mocked(initializeTasksDatabase).mockClear();
  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  expect(shows('Welcome to TaskFlow')).toBe(true);
  expect(initializeTasksDatabase).not.toHaveBeenCalled();
  await press('Get started');
  expect(shows('Works offline')).toBe(true);
  await press('Next');
  expect(shows('Plan with Calendar')).toBe(true);
  await press('Back');
  expect(shows('Works offline')).toBe(true);
  await press('Next');
  await press('Next');
  expect(shows('Organize and track progress')).toBe(true);
  await press('Get started');

  expect(completeOnboarding).toHaveBeenCalledTimes(1);
  expect(initializeTasksDatabase).toHaveBeenCalledWith();
  expect(shows('No tasks yet')).toBe(true);
  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  expect(shows('No tasks yet')).toBe(true);
  expect(shows('Add your first task to get started.')).toBe(true);
  expect(shows('Sort')).toBe(false);

  jest.mocked(createTask).mockImplementationOnce(async task => {
    tasks = [task];
  });
  await press('Add task');
  await typeText('Task title', 'My first task');
  await press('Save');
  expect(shows('My first task')).toBe(true);
  expect(shows('Sort')).toBe(true);
});

test('can skip the first-launch walkthrough from its welcome screen', async () => {
  tasks = [];
  jest.mocked(isOnboardingPending).mockResolvedValue(true);
  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  await press('Skip');
  expect(completeOnboarding).toHaveBeenCalledTimes(1);
  expect(shows('No tasks yet')).toBe(true);
});

test('reloads saved tasks and requests sync on pull-to-refresh', async () => {
  expect(shows(activeTask.title)).toBe(true);
  expect(requestSync).not.toHaveBeenCalled();
  tasks = [completedTask];
  const list = getTaskListView();

  await act(async () => {
    await list.props.refreshControl.props.onRefresh();
  });

  expect(shows(activeTask.title)).toBe(false);
  expect(shows(completedTask.title)).toBe(true);
  expect(requestSync).toHaveBeenCalledTimes(1);
});

test('shows when the device is offline and changes are waiting to sync', async () => {
  expect(shows('Online · Sync up to date')).toBe(true);

  jest.mocked(useTaskSync).mockReturnValue({
    ...taskSync,
    connectionStatus: 'offline',
  });
  jest.mocked(initializeTasksDatabase).mockResolvedValue({
    ...snapshot(),
    sync: { pending: 2, failed: 0, retrying: 0 },
  });

  await act(async () => {
    await getTaskListView().props.refreshControl.props.onRefresh();
  });

  expect(shows('Offline · 2 changes pending')).toBe(true);
  expect(shows(activeTask.title)).toBe(true);
});

test('searches task titles and descriptions and combines search with status filters', async () => {
  await typeText('Search tasks', ' TICKET ');
  expect(shows(completedTask.title)).toBe(true);
  expect(shows(activeTask.title)).toBe(false);

  await typeText('Search tasks', ' WOOL ');
  expect(shows(activeTask.title)).toBe(true);
  expect(shows(completedTask.title)).toBe(false);

  await press('Completed');
  expect(shows('No matching tasks')).toBe(true);
  await press('Clear filters');
  expect(shows(activeTask.title)).toBe(true);
  expect(shows(completedTask.title)).toBe(true);
});

test('filters by one or more priorities and clears the priority selection', async () => {
  await press('High priority');
  expect(shows(completedTask.title)).toBe(true);
  expect(shows(activeTask.title)).toBe(false);
  expect(shows(lowPriorityTask.title)).toBe(false);

  await press('Low priority');
  expect(shows(completedTask.title)).toBe(true);
  expect(shows(lowPriorityTask.title)).toBe(true);
  expect(shows(activeTask.title)).toBe(false);

  await press('High priority');
  expect(shows(completedTask.title)).toBe(false);
  expect(shows(lowPriorityTask.title)).toBe(true);

  await press('All priorities');
  expect(shows(activeTask.title)).toBe(true);
  expect(shows(completedTask.title)).toBe(true);
  expect(shows(lowPriorityTask.title)).toBe(true);
});

test('combines priority, search, and status filters and resets all three', async () => {
  await press('Medium priority');
  await typeText('Search tasks', ' WOOL ');
  expect(shows(activeTask.title)).toBe(true);
  expect(shows(completedTask.title)).toBe(false);
  expect(shows(lowPriorityTask.title)).toBe(false);

  await press('Completed');
  expect(shows('No matching tasks')).toBe(true);

  await press('Clear filters');
  expect(shows(activeTask.title)).toBe(true);
  expect(shows(completedTask.title)).toBe(true);
  expect(shows(lowPriorityTask.title)).toBe(true);

  await press('High priority');
  await typeText('Search tasks', 'wool');
  expect(shows('No matching tasks')).toBe(true);
});

test('exposes task names, checked states, and usable touch targets to accessibility', async () => {
  const checkedTask = renderer.root.findAll(
    node =>
      node.props.accessibilityRole === 'checkbox' &&
      node.props.accessibilityLabel === completedTask.title &&
      typeof node.props.onPress === 'function',
  )[0];
  expect(checkedTask.props.accessibilityState).toEqual({ checked: true });
  expect(StyleSheet.flatten(checkedTask.props.style)).toMatchObject({
    minHeight: 48,
    width: 48,
  });

  await press('Add task');
  const defaultPriority = renderer.root.findAll(
    node =>
      node.props.accessibilityRole === 'radio' &&
      node.props.accessibilityLabel === 'medium priority' &&
      typeof node.props.onPress === 'function',
  )[0];
  expect(defaultPriority.props.accessibilityState).toEqual({ checked: true });
  await press('Cancel creating task');

  await press(`View details for ${completedTask.title}`);
  await press('More task options');
  expect(shows('Task options')).toBe(true);
  await press('Cancel');
  expect(shows('Task options')).toBe(false);
  expect(shows('Task Details')).toBe(true);
});

test('sorts tasks by creation date, due date, and priority', async () => {
  const { id: medium } = activeTask;
  const { id: high } = completedTask;
  const { id: low } = lowPriorityTask;
  expect(visibleTaskIds()).toEqual([high, low, medium]);

  await press('Sort tasks');
  await press('Earliest due date', 'radio');
  expect(visibleTaskIds()).toEqual([medium, high, low]);

  await press('Sort tasks');
  await press('Highest priority', 'radio');
  expect(visibleTaskIds()).toEqual([high, medium, low]);

  await press('Sort tasks');
  await press('Newest first', 'radio');
  expect(visibleTaskIds()).toEqual([high, low, medium]);
});

test('retains the chosen sort order when applying and clearing filters', async () => {
  await press('Sort tasks');
  await press('Highest priority', 'radio');
  await press('Medium priority');
  await press('Low priority');
  await typeText('Search tasks', 'wool');
  await press('Active');
  expect(visibleTaskIds()).toEqual([activeTask.id, lowPriorityTask.id]);

  await press('Completed');
  expect(shows('No matching tasks')).toBe(true);
  await press('Clear filters');
  expect(visibleTaskIds()).toEqual([
    completedTask.id,
    activeTask.id,
    lowPriorityTask.id,
  ]);
});

test('Calendar opens task details and both back controls return to the selected agenda', async () => {
  const today = new Date();
  const firstDue = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - 1,
    8,
  );
  const secondDue = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - 1,
    11,
  );
  tasks = [
    { ...completedTask, dueDate: secondDue.toISOString() },
    { ...activeTask, dueDate: firstDue.toISOString() },
    lowPriorityTask,
  ];

  await press('Calendar');
  if (firstDue.getMonth() !== today.getMonth()) {
    await press('Previous month');
  }
  const selectedDateLabel = firstDue.toLocaleDateString(undefined, {
    dateStyle: 'full',
  });
  await press(selectedDateLabel);
  const calendar = renderer.root
    .findAllByType(FlatList)
    .find(list => list.props.accessibilityLabel === 'Calendar agenda');
  expect(
    calendar?.props.data.map(({ task }: { task: Task }) => task.id),
  ).toEqual([activeTask.id, completedTask.id]);

  await press(`Open task ${activeTask.title}`);
  expect(shows('Task Details')).toBe(true);
  const calendarTabIsSelected = () =>
    renderer.root.findAll(
      node =>
        node.props['aria-selected'] === true &&
        typeof node.props.onPress === 'function' &&
        node
          .findAllByType(Text)
          .some(text => text.props.children === 'Calendar'),
    ).length > 0;
  expect(calendarTabIsSelected()).toBe(true);

  await press('Back to calendar');
  expect(shows('Task Details')).toBe(false);
  expect(calendarTabIsSelected()).toBe(true);
  expect(shows(selectedDateLabel)).toBe(true);

  await press(`Open task ${completedTask.title}`);
  const detailsModal = renderer.root
    .findAllByType(Modal)
    .find(
      modal =>
        modal.props.visible && modal.props.presentationStyle === 'fullScreen',
    );
  expect(detailsModal).toBeDefined();
  await act(async () => {
    detailsModal?.props.onRequestClose();
  });
  expect(shows('Task Details')).toBe(false);
  expect(calendarTabIsSelected()).toBe(true);
  expect(shows(selectedDateLabel)).toBe(true);
});

test('Calendar changes months, returns to today, and refreshes due tasks', async () => {
  const today = new Date();
  const tomorrow = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + 1,
    9,
  );
  const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  tasks = [];
  await press('Calendar');
  expect(shows('No tasks due on this date.')).toBe(true);

  await press('Next month');
  expect(
    shows(
      nextMonth.toLocaleDateString(undefined, {
        month: 'long',
        year: 'numeric',
      }),
    ),
  ).toBe(true);
  await press('Go to today');
  expect(
    shows(today.toLocaleDateString(undefined, { dateStyle: 'full' })),
  ).toBe(true);

  tasks = [{ ...activeTask, dueDate: tomorrow.toISOString() }];
  const calendar = renderer.root
    .findAllByType(FlatList)
    .find(list => list.props.accessibilityLabel === 'Calendar agenda');
  await act(async () => {
    await calendar?.props.refreshControl.props.onRefresh();
  });
  const tomorrowLabel = tomorrow.toLocaleDateString(undefined, {
    dateStyle: 'full',
  });
  if (tomorrow.getMonth() !== today.getMonth()) {
    await press('Next month');
  }
  await press(tomorrowLabel);
  expect(
    calendar?.props.data.map(({ task }: { task: Task }) => task.id),
  ).toEqual([activeTask.id]);
});

test('Calendar creates a task for the selected date and filters the agenda and markers', async () => {
  const today = new Date();
  const selected = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - 1,
    12,
  );
  const label = selected.toLocaleDateString(undefined, { dateStyle: 'full' });
  const existing = { ...completedTask, dueDate: selected.toISOString() };
  tasks = [existing];
  jest.mocked(createTask).mockImplementation(async task => {
    tasks = [task, ...tasks];
  });

  await press('Calendar');
  if (selected.getMonth() !== today.getMonth()) {
    await press('Previous month');
  }
  await press(label);
  const markerCount = () =>
    renderer.root.findAll(
      node =>
        node.props.accessibilityLabel === label &&
        typeof node.props.onPress === 'function',
    )[0]?.props.accessibilityValue?.text;
  expect(markerCount()).toBe('1 task due');
  await press('Show active tasks');
  expect(markerCount()).toBe('0 tasks due');
  expect(shows('No active tasks due on this date.')).toBe(true);

  await press(`Add task for ${label}`);
  await typeText('Task title', 'Check the calendar');
  await press('Save');

  expect(createTask).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Check the calendar',
      dueDate: selected.toISOString(),
    }),
  );
  expect(shows(label)).toBe(true);
  const agendaTitles = () =>
    renderer.root
      .findAllByType(FlatList)
      .find(list => list.props.accessibilityLabel === 'Calendar agenda')
      ?.props.data.map(({ task }: { task: Task }) => task.title);
  expect(agendaTitles()).toEqual(['Check the calendar']);
  expect(markerCount()).toBe('1 task due');

  await press('Show completed tasks');
  expect(agendaTitles()).toEqual([existing.title]);
  await press('Show all tasks');
  expect(markerCount()).toBe('2 tasks due');
});

test('Calendar Week shows the whole week and updates when sync supplies a snapshot', async () => {
  const today = new Date();
  const start = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - today.getDay(),
    9,
  );
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 6,
    11,
  );
  const nextWeek = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 7,
    9,
  );
  tasks = [
    { ...activeTask, dueDate: start.toISOString() },
    { ...completedTask, dueDate: end.toISOString() },
  ];

  await press('Calendar');
  await press('Week');
  const agendaIds = () =>
    renderer.root
      .findAllByType(FlatList)
      .find(list => list.props.accessibilityLabel === 'Calendar agenda')
      ?.props.data.map(({ task }: { task: Task }) => task.id);
  expect(agendaIds()).toEqual([activeTask.id, completedTask.id]);

  const syncListener = jest.mocked(useTaskSync).mock.lastCall?.[1];
  expect(syncListener).toBeDefined();
  tasks = [tasks[0], { ...lowPriorityTask, dueDate: nextWeek.toISOString() }];
  await act(async () => {
    syncListener?.(snapshot());
  });
  expect(agendaIds()).toEqual([activeTask.id]);

  await press('Next week');
  expect(agendaIds()).toEqual([lowPriorityTask.id]);
  await press('Previous week');
  expect(agendaIds()).toEqual([activeTask.id]);
});

test('Calendar shows overdue and unscheduled tasks and schedules an undated task', async () => {
  const today = new Date();
  const past = new Date(today.getFullYear(), today.getMonth() - 1, 1, 9);
  const tomorrow = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + 1,
    12,
  );
  tasks = [
    { ...activeTask, dueDate: past.toISOString() },
    { ...completedTask, dueDate: past.toISOString() },
    lowPriorityTask,
  ];
  jest.mocked(updateTaskFields).mockImplementation(async (id, updates) => {
    tasks = tasks.map(task =>
      task.id === id ? { ...task, ...updates } : task,
    );
  });

  await press('Calendar');
  await press('Overdue');
  const agenda = () =>
    renderer.root
      .findAllByType(FlatList)
      .find(list => list.props.accessibilityLabel === 'Calendar agenda')
      ?.props.data.map(({ task }: { task: Task }) => task.id);
  expect(agenda()).toEqual([activeTask.id]);

  await press('Unscheduled');
  expect(agenda()).toEqual([lowPriorityTask.id]);
  await press(`Open task ${lowPriorityTask.title}`);
  await press('Schedule');
  await press('Tomorrow');
  expect(updateTaskFields).toHaveBeenCalledWith(
    lowPriorityTask.id,
    expect.objectContaining({ dueDate: tomorrow.toISOString() }),
  );
  await press('Back to calendar');
  expect(agenda()).toEqual([]);
  expect(shows('No unscheduled tasks.')).toBe(true);
});

test('Calendar previews later repeat dates without completing the current occurrence', async () => {
  const today = new Date();
  const tomorrow = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + 1,
    12,
  );
  tasks = [
    {
      ...activeTask,
      dueDate: today.toISOString(),
      recurrence: {
        frequency: 'Daily',
        anchorDay: today.getDate(),
        occurrence: 0,
        seriesId: activeTask.id,
      },
    },
  ];
  await press('Calendar');
  if (tomorrow.getMonth() !== today.getMonth()) {
    await press('Next month');
  }
  await press(tomorrow.toLocaleDateString(undefined, { dateStyle: 'full' }));
  expect(shows('Upcoming repeat')).toBe(true);
  expect(updateTaskFields).not.toHaveBeenCalled();
});

test('rejects a whitespace-only title and saves a valid task', async () => {
  jest.mocked(createTask).mockImplementation(async task => {
    tasks = [task, ...tasks];
  });
  await press('High priority');
  await press('Add task');
  await typeText('Task title', '   ');
  await press('Save');
  expect(shows('Please enter a task title.')).toBe(true);
  expect(
    renderer.root
      .findAllByType(Text)
      .some(
        node =>
          node.props.accessibilityRole === 'alert' &&
          node.props.children === 'Please enter a task title.',
      ),
  ).toBe(true);
  expect(createTask).not.toHaveBeenCalled();

  await typeText('Task title', '  Call the hotel ');
  await typeText('Task description', ' Request late check-in ');
  await press('Save');
  expect(createTask).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Call the hotel',
      description: 'Request late check-in',
    }),
  );
  expect(shows('Call the hotel')).toBe(true);
});

test('selects today when confirming a due time without a date', async () => {
  await press('Add task');
  await typeText('Task title', 'Call the hotel');

  await press('Select due time');
  await press('Cancel');
  expect(shows('Select date')).toBe(true);

  await press('Select due time');
  await press("9 o'clock");
  await press('30 minutes');
  await press('Set time');

  const today = new Date();
  expect(
    shows(
      today.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    ),
  ).toBe(true);
  today.setHours(21, 30, 0, 0);
  await press('Save');
  expect(createTask).toHaveBeenCalledWith(
    expect.objectContaining({ dueDate: today.toISOString() }),
  );
});

test('saves a task with an alarm at its due time', async () => {
  await press('Add task');
  await typeText('Task title', 'Pick up a parcel');
  await press('Select due time');
  await press('Set time');
  await chooseDropdownOption('Reminder', 'Alarm at due time');
  await press('Save');

  expect(createTask).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Pick up a parcel',
      dueDate: expect.any(String),
      reminder: 'Alarm at due time',
    }),
  );
});

test('deletes a task only after confirmation', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(deleteTask).mockImplementation(async id => {
    tasks = tasks.filter(task => task.id !== id);
  });
  await press(`View details for ${activeTask.title}`);
  await press('Delete');
  expect(deleteTask).not.toHaveBeenCalled();

  const confirm = alert.mock.calls[0][2]?.find(
    button => button.text === 'Delete',
  );
  expect(confirm?.onPress).toBeDefined();
  await act(async () => {
    confirm?.onPress?.();
  });
  expect(deleteTask).toHaveBeenCalledWith(activeTask.id);
  expect(shows(activeTask.title)).toBe(false);
});

test('Stats updates status counts and completion after task edits and incoming sync', async () => {
  const duePast = new Date(Date.now() - 86_400_000).toISOString();
  const dueFuture = new Date(Date.now() + 86_400_000).toISOString();
  const future = { ...lowPriorityTask, id: 'future', dueDate: dueFuture };
  tasks = [
    { ...activeTask, dueDate: duePast },
    { ...completedTask, dueDate: duePast },
    lowPriorityTask,
    future,
  ];
  jest.mocked(updateTaskFields).mockImplementation(async (id, updates) => {
    tasks = tasks.map(task =>
      task.id === id ? { ...task, ...updates } : task,
    );
  });
  jest.mocked(deleteTask).mockImplementation(async id => {
    tasks = tasks.filter(task => task.id !== id);
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await act(async () => {
    await getTaskListView().props.refreshControl.props.onRefresh();
  });

  const expectStats = (
    total: number,
    active: number,
    completed: number,
    overdue: number,
    rate: number,
  ) => {
    for (const label of [
      `Total tasks, ${total}`,
      `Active tasks, ${active}`,
      `Completed tasks, ${completed}`,
      `Overdue tasks, ${overdue}`,
    ]) {
      expect(
        renderer.root.findAll(node => node.props.accessibilityLabel === label)
          .length,
      ).toBeGreaterThan(0);
    }
    const progress = renderer.root.findAll(
      node => node.props.accessibilityRole === 'progressbar',
    )[0];
    expect(progress?.props.accessibilityValue.now).toBe(rate);
    expect(shows(`${rate}%`)).toBe(true);
  };

  await press('Stats');
  expectStats(4, 3, 1, 1, 25);

  await press('Tasks');
  await press(`View details for ${activeTask.title}`);
  await press('Mark as Completed');
  await press('Back to tasks');
  await press('Stats');
  expectStats(4, 2, 2, 0, 50);

  await press('Tasks');
  await press(`View details for ${completedTask.title}`);
  await press('Delete');
  await act(async () => {
    alert.mock.lastCall?.[2]
      ?.find(button => button.text === 'Delete')
      ?.onPress?.();
  });
  expect(deleteTask).toHaveBeenCalledWith(completedTask.id);
  await press('Stats');
  expectStats(3, 2, 1, 0, 33);

  tasks = tasks.filter(task => task.id !== future.id);
  const syncListener = jest.mocked(useTaskSync).mock.lastCall?.[1];
  await act(async () => {
    syncListener?.(snapshot());
  });
  expectStats(2, 1, 1, 0, 50);
});

test('Stats shows loading, retries a load error, and handles an empty task list', async () => {
  let rejectInitialLoad: ((reason: Error) => void) | undefined;
  jest.mocked(initializeTasksDatabase).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectInitialLoad = reject;
      }),
  );
  await act(async () => {
    renderer.unmount();
  });
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  await press('Stats');
  expect(shows('Loading stats…')).toBe(true);

  await act(async () => {
    rejectInitialLoad?.(new Error('Database unavailable'));
  });
  expect(shows('Could not load stats.')).toBe(true);

  tasks = [];
  await press('Retry loading stats');
  expect(shows('Could not load stats.')).toBe(false);
  expect(shows('No tasks yet.')).toBe(true);
  expect(
    renderer.root.findAll(
      node => node.props.accessibilityLabel === 'Total tasks, 0',
    ).length,
  ).toBeGreaterThan(0);
});

test('Stats breaks down saved tasks and returns from Task Details to the matching list', async () => {
  const now = new Date(2026, 11, 15, 12);
  jest.spyOn(Date, 'now').mockReturnValue(now.getTime());
  const due = (days: number, hours: number) =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + days,
      hours,
    ).toISOString();
  const upcoming = {
    ...activeTask,
    id: 'upcoming',
    title: 'Upcoming task',
    priority: 'high' as const,
    dueDate: due(7, 23),
    list: 'Custom list',
  };
  tasks = [
    { ...activeTask, dueDate: due(0, 9), list: 'Work' },
    { ...completedTask, dueDate: due(0, 9), list: 'Work' },
    { ...lowPriorityTask, dueDate: due(0, 17) },
    upcoming,
    { ...upcoming, id: 'later', title: 'Later task', dueDate: due(8, 0) },
    { ...lowPriorityTask, id: 'undated', list: 'Personal' },
  ];
  jest.mocked(updateTaskFields).mockImplementation(async (id, updates) => {
    tasks = tasks.map(task =>
      task.id === id ? { ...task, ...updates } : task,
    );
  });
  await act(async () => {
    await getTaskListView().props.refreshControl.props.onRefresh();
  });
  await press('Stats');

  const taskIds = () =>
    renderer.root
      .findAllByType(FlatList)
      .find(list => list.props.accessibilityLabel === 'Tasks in this breakdown')
      ?.props.data.map((task: Task) => task.id);
  const openGroup = async (label: string, ids: string[]) => {
    await press(label);
    expect(taskIds()).toEqual(ids);
  };
  await openGroup('Medium, 1 active · 1 overdue', [activeTask.id]);
  await press('Back to stats');
  await openGroup('Work, 1 active · 1 completed', [
    activeTask.id,
    completedTask.id,
  ]);
  await press('Back to stats');
  await openGroup('No list, 1 active · 0 completed', [lowPriorityTask.id]);
  await press('Back to stats');
  await openGroup('Due today, 1 task', [lowPriorityTask.id]);
  await press('Back to stats');
  await openGroup('No date, 1 task', ['undated']);
  await press('Back to stats');
  await openGroup('Next 7 days, 1 task', [upcoming.id]);
  await press(`Open task ${upcoming.title}`);
  expect(shows('Task Details')).toBe(true);
  await press('Mark as Completed');
  await press('Back to matching tasks');
  expect(taskIds()).toEqual([]);
  expect(shows('No matching tasks.')).toBe(true);
  await press('Back to stats');
  await openGroup(
    'Total tasks, 6',
    tasks.map(task => task.id),
  );
});

test('Stats shows zero-count days, switches completion ranges, and opens a day', async () => {
  const local = (day: number, hour = 10) => new Date(2026, 11, day, hour);
  jest.spyOn(Date, 'now').mockReturnValue(local(15, 12).getTime());
  const completedOn = (day: number, id: string) => ({
    ...completedTask,
    id,
    title: `Completed ${id}`,
    completedAt: local(day).toISOString(),
  });
  tasks = [
    completedOn(15, 'today'),
    completedOn(9, 'week-start'),
    completedOn(8, 'older'),
    completedOn(-15, 'outside'),
    completedTask,
    { ...activeTask, completedAt: local(15).toISOString() },
    { ...completedOn(15, 'future'), completedAt: local(15, 18).toISOString() },
  ];
  await act(async () => {
    await getTaskListView().props.refreshControl.props.onRefresh();
  });
  await press('Stats');

  const chartDays = () => [
    ...new Set<string>(
      renderer.root
        .findAll(node =>
          /, \d+ completions?$/.test(node.props.accessibilityLabel ?? ''),
        )
        .map(node => node.props.accessibilityLabel),
    ),
  ];
  const dayLabel = (day: number) =>
    local(day).toLocaleDateString(undefined, { dateStyle: 'full' });

  expect(shows('Completion trends')).toBe(true);
  expect(chartDays()).toHaveLength(7);
  expect(chartDays()[0]).toBe(`${dayLabel(9)}, 1 completion`);
  expect(shows('2 tasks completed')).toBe(true);
  await press(`${dayLabel(14)}, 0 completions`);
  expect(shows('No matching tasks.')).toBe(true);
  await press('Back to stats');

  await press('Last 30 days');
  expect(chartDays()).toHaveLength(30);
  expect(shows('3 tasks completed')).toBe(true);
  await press(`${dayLabel(8)}, 1 completion`);
  const dayTasks = renderer.root
    .findAllByType(FlatList)
    .find(list => list.props.accessibilityLabel === 'Tasks in this breakdown')
    ?.props.data;
  expect(dayTasks.map((task: Task) => task.id)).toEqual(['older']);
  await press('Back to stats');
  expect(chartDays()).toHaveLength(30);
});

test('Settings displays permission and sync state and opens the existing controls', async () => {
  jest.mocked(getTaskReminderPermission).mockResolvedValue('Off');
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  await press('Settings');
  expect(shows('Off')).toBe(true);
  expect(shows('Online')).toBe(true);
  expect(shows('0 pending · 0 failed')).toBe(true);

  await press('Open device settings');
  expect(openSettings).toHaveBeenCalledTimes(1);
  await press('Sync now');
  expect(requestSync).toHaveBeenCalledTimes(1);

  jest
    .mocked(useTaskSync)
    .mockReturnValue({ ...taskSync, connectionStatus: 'offline' });
  const syncListener = jest.mocked(useTaskSync).mock.lastCall?.[1];
  await act(async () => {
    syncListener?.({
      ...snapshot(),
      sync: { pending: 2, failed: 1, retrying: 0 },
    });
  });
  expect(shows('Offline')).toBe(true);
  expect(shows('2 pending · 1 failed')).toBe(true);
  const syncButton = renderer.root.findAll(
    node =>
      node.props.accessibilityRole === 'button' &&
      typeof node.props.onPress === 'function' &&
      node.findAllByType(Text).some(text => text.props.children === 'Sync now'),
  )[0];
  expect(syncButton?.props.disabled).toBe(true);
  await press('Retry failed sync');
  expect(retryFailedTaskSync).toHaveBeenCalledTimes(1);
});

const chooseDropdownOption = async (label: string, value: string) => {
  const control = renderer.root.findAll(
    node =>
      node.props.accessibilityLabel === label &&
      typeof node.props.onChange === 'function',
  )[0];
  expect(control).toBeDefined();
  await act(async () => control.props.onChange({ value }));
};

test('Settings persists appearance and applies task defaults to both creation screens', async () => {
  jest.mocked(getTaskReminderPermission).mockResolvedValue('Allowed');
  await press('Settings');
  await press('Dark', 'radio');
  expect(renderer.root.findByType(StatusBar).props.barStyle).toBe(
    'light-content',
  );

  await chooseDropdownOption('Default priority', 'high');
  await chooseDropdownOption('Default list', 'Work');
  await chooseDropdownOption('Default reminder', '15 minutes before');

  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  expect(renderer.root.findByType(StatusBar).props.barStyle).toBe(
    'light-content',
  );

  await press('Add task');
  const creationDropdowns = renderer.root.findAllByType(Dropdown);
  const repeatDropdown = creationDropdowns.find(
    node => node.props.accessibilityLabel === 'Repeat task',
  );
  expect(repeatDropdown?.props.activeColor).toBe(
    `${darkTheme.colors.primary}18`,
  );
  await typeText('Task title', 'No deadline');
  await press('Save');
  expect(createTask).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: 'No deadline',
      priority: 'high',
      list: 'Work',
      reminder: 'None',
    }),
  );

  await press('Calendar');
  const today = new Date().toLocaleDateString(undefined, { dateStyle: 'full' });
  await press(`Add task for ${today}`);
  await typeText('Task title', 'Scheduled');
  await press('Save');
  expect(createTask).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: 'Scheduled',
      priority: 'high',
      list: 'Work',
      reminder: '15 minutes before',
    }),
  );
});

test('Settings pauses and restores local reminders without editing tasks', async () => {
  jest.mocked(getTaskReminderPermission).mockResolvedValue('Allowed');
  await press('Settings');
  const toggle = () => renderer.root.findByType(Switch);
  await act(async () => toggle().props.onValueChange(false));
  expect(savedPreferences.remindersEnabled).toBe(false);
  expect(syncTaskReminders).toHaveBeenLastCalledWith(tasks, false);

  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  await press('Settings');
  expect(toggle().props.value).toBe(false);
  await act(async () => toggle().props.onValueChange(true));
  expect(savedPreferences.remindersEnabled).toBe(true);
  expect(syncTaskReminders).toHaveBeenLastCalledWith(tasks, true);
  expect(updateTaskFields).not.toHaveBeenCalled();
});

test('Settings applies startup, sorting, and Calendar preferences across restart', async () => {
  await press('Settings');
  await chooseDropdownOption('Start tab', 'Calendar');
  await chooseDropdownOption('Default task sort', 'priority');
  await chooseDropdownOption('Default Calendar view', 'Week');
  await chooseDropdownOption('Week starts on', 'Monday');

  await press('Tasks');
  expect(visibleTaskIds()).toEqual([
    completedTask.id,
    activeTask.id,
    lowPriorityTask.id,
  ]);

  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  expect(shows('Week agenda')).toBe(true);
  const labels = renderer.root
    .findAllByType(Text)
    .map(node => node.props.children);
  expect(labels.indexOf('Mon')).toBeGreaterThanOrEqual(0);
  expect(labels.indexOf('Mon')).toBeLessThan(labels.indexOf('Sun'));

  const today = new Date();
  const monday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - ((today.getDay() + 6) % 7),
    12,
  );
  const sunday = new Date(
    monday.getFullYear(),
    monday.getMonth(),
    monday.getDate() + 6,
    12,
  );
  const shortDate = (day: Date) =>
    day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  expect(shows(`${shortDate(monday)} – ${shortDate(sunday)}`)).toBe(true);
  await press('Month');
  expect(shows('Week agenda')).toBe(false);
  expect(savedPreferences.defaultCalendarView).toBe('Week');
});

test('Settings confirms a preference reset and leaves saved tasks alone', async () => {
  await press('Settings');
  await press('Dark', 'radio');
  await chooseDropdownOption('Week starts on', 'Monday');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(saveAppPreferences).mockClear();

  expect(shows('About TaskFlow')).toBe(true);
  expect(shows('Project version')).toBe(true);
  await press('Reset preferences');
  expect(saveAppPreferences).not.toHaveBeenCalled();
  expect(alert.mock.lastCall?.[0]).toBe('Reset preferences?');
  await act(async () => {
    await alert.mock.lastCall?.[2]
      ?.find(button => button.text === 'Reset preferences')
      ?.onPress?.();
  });
  expect(saveAppPreferences).toHaveBeenCalledWith(defaultPreferences);
  expect(savedPreferences).toEqual(defaultPreferences);
  expect(createTask).not.toHaveBeenCalled();
  expect(updateTaskFields).not.toHaveBeenCalled();
  expect(deleteAllTasks).not.toHaveBeenCalled();
  expect(deleteTask).not.toHaveBeenCalled();
});

test('Settings deletes all tasks only after confirmation and refreshes reminders', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(deleteAllTasks).mockImplementation(async () => {
    tasks = [];
  });

  await press('Completed');
  await press('Settings');
  await press('Delete all tasks');
  expect(deleteAllTasks).not.toHaveBeenCalled();
  expect(alert.mock.lastCall?.[0]).toBe('Delete all tasks?');
  const buttons = alert.mock.lastCall?.[2];
  expect(buttons).toContainEqual({ text: 'Cancel', style: 'cancel' });
  await act(async () => {
    await buttons?.find(button => button.style === 'destructive')?.onPress?.();
  });

  expect(deleteAllTasks).toHaveBeenCalledTimes(1);
  expect(syncTaskReminders).toHaveBeenLastCalledWith([], true);
  expect(saveAppPreferences).not.toHaveBeenCalled();
  await press('Tasks');
  expect(shows('No tasks yet')).toBe(true);
});

test('Tasks combines list and due-date filters with search and completion status', async () => {
  const today = new Date();
  const yesterday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - 1,
    9,
  );
  const todayDue = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
    12,
  );
  tasks = [
    { ...activeTask, list: 'Work', dueDate: yesterday.toISOString() },
    { ...completedTask, list: 'Work', dueDate: todayDue.toISOString() },
    lowPriorityTask,
  ];
  await act(async () => {
    await getTaskListView().props.refreshControl.props.onRefresh();
  });

  await chooseDropdownOption('Filter by list', 'list:Work');
  await chooseDropdownOption('Filter by due date', 'overdue');
  expect(visibleTaskIds()).toEqual([activeTask.id]);

  await press('Completed');
  expect(shows('No matching tasks')).toBe(true);
  await chooseDropdownOption('Filter by due date', 'today');
  expect(visibleTaskIds()).toEqual([completedTask.id]);

  await press('All');
  await chooseDropdownOption('Filter by list', 'none');
  await chooseDropdownOption('Filter by due date', 'none');
  await typeText('Search tasks', 'blanket');
  expect(visibleTaskIds()).toEqual([lowPriorityTask.id]);
  await press('Completed');
  await press('Clear filters');
  expect(visibleTaskIds()).toHaveLength(3);
});

test('editing a task can clear its due time, reminder, and repeat together', async () => {
  tasks = [
    {
      ...activeTask,
      reminder: '15 minutes before',
      recurrence: {
        frequency: 'Daily',
        seriesId: activeTask.id,
        occurrence: 0,
        anchorDay: 10,
      },
    },
  ];
  jest.mocked(saveTask).mockImplementation(async task => {
    tasks = tasks.map(item => (item.id === task.id ? task : item));
  });
  await act(async () => {
    await getTaskListView().props.refreshControl.props.onRefresh();
  });
  await press(`View details for ${activeTask.title}`);
  await press('Edit');
  await press('Clear due date');
  await press('Update');
  expect(saveTask).toHaveBeenCalledWith(
    expect.objectContaining({
      id: activeTask.id,
      dueDate: undefined,
      reminder: 'None',
      recurrence: undefined,
    }),
  );
  expect(generateTaskId).not.toHaveBeenCalled();
  await press('Back to tasks');
  await chooseDropdownOption('Filter by due date', 'none');
  expect(visibleTaskIds()).toEqual([activeTask.id]);
});

test('new tasks and duplicated tasks use IDs from the repository', async () => {
  jest.mocked(createTask).mockImplementation(async task => {
    tasks = [task, ...tasks];
  });

  await press('Add task');
  await typeText('Task title', 'Fresh task');
  await press('Save');
  expect(createTask).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: 'generated-1',
      title: 'Fresh task',
    }),
  );

  await press('View details for Fresh task');
  await press('Duplicate');
  expect(createTask).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: 'generated-2',
      title: 'Fresh task (copy)',
    }),
  );
});
