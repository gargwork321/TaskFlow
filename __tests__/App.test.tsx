/**
 * @format
 */

import React from 'react';
import { Alert, FlatList, StyleSheet, Text, TextInput } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import App from '../App';
import {
  createTask,
  deleteTask,
  getTaskList,
  initializeTasksDatabase,
} from '../src/features/tasks/data/tasksRepository';
import type { Task } from '../src/features/tasks/domain/Task';
import { useTaskSync } from '../src/features/tasks/sync/useTaskSync';

jest.mock('../src/features/tasks/data/tasksRepository', () => ({
  initializeTasksDatabase: jest.fn(),
  getTaskList: jest.fn(),
  createTask: jest.fn(),
  deleteTask: jest.fn(),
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
      node.props.accessibilityRole === role &&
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
  tasks = [activeTask, completedTask, lowPriorityTask];
  jest
    .mocked(initializeTasksDatabase)
    .mockImplementation(async () => snapshot());
  jest.mocked(getTaskList).mockImplementation(async () => snapshot());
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
