import notifee, {
  AndroidCategory,
  AndroidImportance,
  AuthorizationStatus,
  TriggerType,
} from '@notifee/react-native';
import { Platform } from 'react-native';
import { TASK_ALARM_REMINDER } from '../src/features/tasks/constants/taskConstants';
import type { Task } from '../src/features/tasks/domain/Task';
import { syncTaskReminders } from '../src/features/tasks/reminders/taskReminders';

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    getNotificationSettings: jest.fn(),
    getTriggerNotifications: jest.fn(),
    createChannel: jest.fn(),
    createTriggerNotification: jest.fn(),
    cancelTriggerNotifications: jest.fn(),
  },
  AndroidCategory: { ALARM: 'alarm' },
  AndroidImportance: { HIGH: 4 },
  AuthorizationStatus: { AUTHORIZED: 1 },
  TriggerType: { TIMESTAMP: 0 },
}));

test('schedules an offset reminder, updates its time and cancels on completion', async () => {
  const firstDue = Date.now() + 3_600_000;
  const task: Task = {
    id: 'upcoming',
    title: 'Upcoming task',
    priority: 'medium',
    dueDate: new Date(firstDue).toISOString(),
    isCompleted: false,
    syncStatus: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    reminder: '15 minutes before',
  };
  jest.mocked(notifee.getNotificationSettings).mockResolvedValue({
    authorizationStatus: AuthorizationStatus.AUTHORIZED,
  } as Awaited<ReturnType<typeof notifee.getNotificationSettings>>);
  jest.mocked(notifee.getTriggerNotifications).mockResolvedValue([]);

  await syncTaskReminders([task]);
  const id = 'task-reminder:upcoming';
  expect(notifee.createTriggerNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({ id, title: task.title }),
    { type: TriggerType.TIMESTAMP, timestamp: firstDue - 900_000 },
  );

  jest.mocked(notifee.getTriggerNotifications).mockResolvedValue([
    {
      notification: { id, title: task.title, body: 'Task due reminder' },
      trigger: { type: TriggerType.TIMESTAMP, timestamp: firstDue - 900_000 },
    },
  ]);
  await syncTaskReminders([task]);
  expect(notifee.createTriggerNotification).toHaveBeenCalledTimes(1);

  const newDue = firstDue + 3_600_000;
  const rescheduled = { ...task, dueDate: new Date(newDue).toISOString() };
  await syncTaskReminders([rescheduled]);
  expect(notifee.createTriggerNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({ id }),
    { type: TriggerType.TIMESTAMP, timestamp: newDue - 900_000 },
  );

  await syncTaskReminders([{ ...rescheduled, isCompleted: true }]);
  expect(notifee.cancelTriggerNotifications).toHaveBeenCalledWith([id]);
});

test('switches to a sounding alarm at the same due time and keeps it scheduled', async () => {
  jest.clearAllMocks();
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  const timestamp = Date.now() + 60_000;
  const task: Task = {
    id: 'alarm',
    title: 'Alarm task',
    priority: 'medium',
    dueDate: new Date(timestamp).toISOString(),
    reminder: TASK_ALARM_REMINDER,
    isCompleted: false,
    syncStatus: 'synced',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const id = 'task-reminder:alarm';
  const trigger = { type: TriggerType.TIMESTAMP, timestamp } as const;
  jest.mocked(notifee.getNotificationSettings).mockResolvedValue({
    authorizationStatus: AuthorizationStatus.AUTHORIZED,
  } as Awaited<ReturnType<typeof notifee.getNotificationSettings>>);
  jest.mocked(notifee.getTriggerNotifications).mockResolvedValue([
    {
      notification: {
        id,
        title: task.title,
        body: 'Task due reminder',
        android: {
          channelId: 'task-reminders',
          smallIcon: 'ic_taskflow_notification',
        },
      },
      trigger,
    },
  ]);

  try {
    await syncTaskReminders([task]);
    expect(notifee.createChannel).toHaveBeenCalledWith({
      id: 'task-alarms',
      name: 'Task alarms',
      importance: AndroidImportance.HIGH,
      sound: 'default',
    });
    expect(notifee.createTriggerNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id,
        body: 'Task alarm',
        android: expect.objectContaining({
          channelId: 'task-alarms',
          category: AndroidCategory.ALARM,
          sound: 'default',
        }),
        ios: expect.objectContaining({ sound: 'default' }),
      }),
      trigger,
    );

    const [notification] = jest.mocked(notifee.createTriggerNotification).mock
      .calls[0];
    jest
      .mocked(notifee.getTriggerNotifications)
      .mockResolvedValue([{ notification, trigger }]);
    await syncTaskReminders([task]);
    expect(notifee.createTriggerNotification).toHaveBeenCalledTimes(1);
  } finally {
    platform.restore();
  }
});

test('pausing cancels only task reminders and resuming restores upcoming reminders', async () => {
  jest.clearAllMocks();
  const timestamp = Date.now() + 60_000;
  const id = 'task-reminder:resume';
  const task: Task = {
    id: 'resume',
    title: 'Upcoming reminder',
    priority: 'medium',
    dueDate: new Date(timestamp).toISOString(),
    reminder: 'At due time',
    isCompleted: false,
    syncStatus: 'synced',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const trigger = { type: TriggerType.TIMESTAMP, timestamp } as const;
  const unrelated = { notification: { id: 'unrelated' }, trigger };
  jest
    .mocked(notifee.getTriggerNotifications)
    .mockResolvedValue([
      unrelated,
      { notification: { id, title: task.title }, trigger },
    ]);
  await syncTaskReminders([task], false);
  expect(notifee.cancelTriggerNotifications).toHaveBeenCalledWith([id]);
  expect(notifee.createTriggerNotification).not.toHaveBeenCalled();

  jest.mocked(notifee.getTriggerNotifications).mockResolvedValue([unrelated]);
  jest.mocked(notifee.getNotificationSettings).mockResolvedValue({
    authorizationStatus: AuthorizationStatus.AUTHORIZED,
  } as Awaited<ReturnType<typeof notifee.getNotificationSettings>>);
  await syncTaskReminders([task], true);
  expect(notifee.createTriggerNotification).toHaveBeenCalledWith(
    expect.objectContaining({ id }),
    trigger,
  );
});
