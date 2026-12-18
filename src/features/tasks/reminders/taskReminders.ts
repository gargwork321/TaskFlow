import notifee, {
  AndroidCategory,
  AndroidImportance,
  AuthorizationStatus,
  TriggerType,
} from '@notifee/react-native';
import { Alert, Linking, Platform } from 'react-native';
import { TASK_ALARM_REMINDER } from '../constants/taskConstants';
import type { Task } from '../domain/Task';

const notificationPrefix = 'task-reminder:';
const reminderChannel = { id: 'task-reminders', name: 'Task reminders' };
const alarmChannel = {
  id: 'task-alarms',
  name: 'Task alarms',
  importance: AndroidImportance.HIGH,
  sound: 'default',
};
const smallIcon = 'ic_taskflow_notification';
const reminderMinutes = new Map<string, number>([
  ['At due time', 0],
  [TASK_ALARM_REMINDER, 0],
  ['15 minutes before', 15],
  ['1 hour before', 60],
]);

export const getTaskReminderPermission = async () => {
  const { authorizationStatus } = await notifee.getNotificationSettings();
  if (authorizationStatus >= AuthorizationStatus.AUTHORIZED) {
    return 'Allowed';
  }
  return authorizationStatus === AuthorizationStatus.NOT_DETERMINED
    ? 'Not requested'
    : 'Off';
};

export const askForTaskReminderPermission = async () => {
  try {
    const { authorizationStatus } = await notifee.requestPermission();
    if (authorizationStatus === AuthorizationStatus.DENIED) {
      Alert.alert(
        'Notifications are off',
        'Allow TaskFlow notifications in device settings to receive task reminders.',
        [
          { text: 'Later', style: 'cancel' },
          { text: 'Open settings', onPress: () => Linking.openSettings() },
        ],
      );
    }
  } catch (error) {
    console.warn('Could not request task reminder permission.', error);
  }
};

let reminderUpdate = Promise.resolve();

export const syncTaskReminders = (tasks: Task[], enabled = true) => {
  reminderUpdate = reminderUpdate
    .then(() => reconcileTaskReminders(tasks, enabled))
    .catch(error => console.warn('Could not update task reminders.', error));
  return reminderUpdate;
};

const reconcileTaskReminders = async (tasks: Task[], enabled: boolean) => {
  if (enabled) {
    const { authorizationStatus } = await notifee.getNotificationSettings();
    if (authorizationStatus < AuthorizationStatus.AUTHORIZED) {
      return;
    }
  }

  const now = Date.now();
  const reminders = (enabled ? tasks : []).flatMap(task => {
    const minutes = reminderMinutes.get(task.reminder ?? '');
    if (task.isCompleted || minutes === undefined || !task.dueDate) {
      return [];
    }
    const alarm = task.reminder === TASK_ALARM_REMINDER;
    const timestamp = Date.parse(task.dueDate) - minutes * 60_000;
    return timestamp > now
      ? [
          {
            id: `${notificationPrefix}${task.id}`,
            title: task.title,
            body: alarm ? 'Task alarm' : 'Task due reminder',
            channel: alarm ? alarmChannel : reminderChannel,
            alarm,
            timestamp,
          },
        ]
      : [];
  });
  const desired = reminders
    .sort((first, second) => first.timestamp - second.timestamp)
    .slice(0, 50);
  const existing = new Map(
    (await notifee.getTriggerNotifications())
      .filter(({ notification }) =>
        notification.id?.startsWith(notificationPrefix),
      )
      .map(trigger => [trigger.notification.id, trigger]),
  );
  const desiredIds = new Set(desired.map(reminder => reminder.id));
  const cancelled = [...existing.keys()].filter(
    (id): id is string => id !== undefined && !desiredIds.has(id),
  );
  if (cancelled.length) {
    await notifee.cancelTriggerNotifications(cancelled);
  }

  const changed = desired.filter(({ id, title, body, channel, timestamp }) => {
    const scheduled = existing.get(id);
    return (
      scheduled?.notification.title !== title ||
      scheduled.notification.body !== body ||
      scheduled.trigger.type !== TriggerType.TIMESTAMP ||
      scheduled.trigger.timestamp !== timestamp ||
      (Platform.OS === 'android' &&
        (scheduled.notification.android?.channelId !== channel.id ||
          scheduled.notification.android?.smallIcon !== smallIcon))
    );
  });
  if (Platform.OS === 'android') {
    for (const channel of new Set(changed.map(reminder => reminder.channel))) {
      await notifee.createChannel(channel);
    }
  }

  for (const { id, title, body, channel, alarm, timestamp } of changed) {
    if (timestamp <= Date.now()) {
      continue;
    }
    await notifee.createTriggerNotification(
      {
        id,
        title,
        body,
        android: {
          channelId: channel.id,
          smallIcon,
          pressAction: { id: 'default' },
          ...(alarm && { category: AndroidCategory.ALARM, sound: 'default' }),
        },
        ios: {
          ...(alarm && { sound: 'default' }),
          foregroundPresentationOptions: {
            banner: true,
            list: true,
            sound: true,
          },
        },
      },
      { type: TriggerType.TIMESTAMP, timestamp },
    );
  }
};
