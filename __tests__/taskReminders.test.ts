import notifee, {
  AuthorizationStatus,
  TriggerType,
} from '@notifee/react-native';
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
      notification: { id, title: task.title },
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
