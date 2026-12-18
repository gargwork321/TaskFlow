import { useCallback, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Info,
  ListChecks,
  Palette,
  RefreshCw,
  Trash2,
} from 'lucide-react-native';
import { Dropdown } from 'react-native-element-dropdown';
import { SafeAreaView } from 'react-native-safe-area-context';
import { version as projectVersion } from '../../../../../package.json';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import {
  CALENDAR_VIEWS,
  TASK_PRIORITIES,
  TASK_REMINDERS,
  TASK_SORT_OPTIONS,
  WEEK_START_DAYS,
} from '../../constants/taskConstants';
import { useAppPreferences } from '../../data/AppPreferencesProvider';
import {
  APPEARANCE_MODES,
  DEFAULT_TASK_LISTS,
  defaultPreferences,
  START_TABS,
  type AppPreferences,
} from '../../domain/AppPreferences';
import { useTaskData } from '../../data/TaskDataProvider';
import { deleteAllTasks } from '../../data/tasksRepository';
import {
  askForTaskReminderPermission,
  getTaskReminderPermission,
} from '../../reminders/taskReminders';
import { reportDatabaseError } from '../taskActions';
import { createSettingsStyles } from './styles';

const connectionLabels = {
  online: 'Online',
  offline: 'Offline',
  unknown: 'Checking connection…',
};

const priorityOptions = TASK_PRIORITIES.map(value => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));
const listOptions = DEFAULT_TASK_LISTS.map(value => ({
  value,
  label: value || 'No list',
}));
const namedOptions = <Value extends string>(values: readonly Value[]) =>
  values.map(value => ({ value, label: value }));
const reminderOptions = namedOptions(TASK_REMINDERS);
const startTabOptions = namedOptions(START_TABS);
const calendarViewOptions = namedOptions(CALENDAR_VIEWS);
const weekStartOptions = namedOptions(WEEK_START_DAYS);
const sortOptions = [...TASK_SORT_OPTIONS];

type PreferenceDropdownProps<Value extends string> = {
  label: string;
  options: { label: string; value: Value }[];
  value: Value;
  disabled: boolean;
  onChange: (value: Value) => void;
};

const PreferenceDropdown = <Value extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: PreferenceDropdownProps<Value>) => {
  const { colors } = useAppTheme();
  const styles = createSettingsStyles(colors);
  return (
    <View style={styles.infoRow}>
      <Text style={styles.label}>{label}</Text>
      <Dropdown
        accessibilityLabel={label}
        disable={disabled}
        data={options}
        labelField="label"
        valueField="value"
        value={value}
        onChange={item => onChange(item.value)}
        style={styles.dropdown}
        containerStyle={styles.dropdownMenu}
        itemTextStyle={styles.label}
        selectedTextStyle={styles.secondaryText}
        activeColor={colors.background}
        renderRightIcon={() => (
          <ChevronDown color={colors.secondaryText} size={18} />
        )}
      />
    </View>
  );
};

const Settings = () => {
  const { colors } = useAppTheme();
  const styles = createSettingsStyles(colors);
  const {
    taskList,
    connectionStatus,
    syncingTaskId,
    syncUnavailable,
    requestSync,
    retryFailedSync,
    reloadTasks,
  } = useTaskData();
  const {
    preferences,
    ready,
    loadError,
    reloadPreferences,
    updatePreferences,
  } = useAppPreferences();
  const [saving, setSaving] = useState(false);
  const [permission, setPermission] = useState('Checking permission…');
  const [syncing, setSyncing] = useState(false);
  const [deletingTasks, setDeletingTasks] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let revision = 0;
      const refreshPermission = async () => {
        const request = ++revision;
        try {
          const status = await getTaskReminderPermission();
          if (request === revision) {
            setPermission(status);
          }
        } catch {
          if (request === revision) {
            setPermission('Permission unavailable');
          }
        }
      };
      refreshPermission();
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'active') {
          refreshPermission();
        }
      });
      return () => {
        revision += 1;
        subscription.remove();
      };
    }, []),
  );

  const openDeviceSettings = async () => {
    try {
      await Linking.openSettings();
    } catch {
      Alert.alert('Could not open device settings');
    }
  };

  const runSync = async (action: () => Promise<void> | undefined) => {
    setSyncing(true);
    try {
      await action();
    } catch (error) {
      reportDatabaseError('sync tasks', error);
    } finally {
      setSyncing(false);
    }
  };

  const savePreference = async (
    patch: Partial<AppPreferences>,
    requestReminderPermission = false,
  ) => {
    setSaving(true);
    try {
      await updatePreferences(patch);
      if (requestReminderPermission && permission !== 'Allowed') {
        await askForTaskReminderPermission();
        const updatedPermission = await getTaskReminderPermission().catch(
          () => 'Permission unavailable',
        );
        setPermission(updatedPermission);
        await reloadTasks();
      }
    } catch (error) {
      reportDatabaseError('save preferences', error);
    } finally {
      setSaving(false);
    }
  };

  const confirmReset = () => {
    Alert.alert(
      'Reset preferences?',
      'Restore the default Settings choices on this device. Your tasks and their reminder choices will stay as they are.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset preferences',
          onPress: () => savePreference(defaultPreferences),
        },
      ],
    );
  };

  const clearTasks = async () => {
    setDeletingTasks(true);
    try {
      await deleteAllTasks();
      await reloadTasks();
    } catch (error) {
      reportDatabaseError('delete all tasks', error);
    } finally {
      setDeletingTasks(false);
    }
  };

  const confirmDeleteAll = () => {
    Alert.alert(
      'Delete all tasks?',
      'This permanently deletes all active and completed tasks and cancels their reminders.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete all tasks', style: 'destructive', onPress: clearTasks },
      ],
    );
  };

  const deleteTasksDisabled = deletingTasks || !taskList?.tasks.length;
  const preferencesDisabled = !ready || saving;
  const syncingNow = syncing || syncingTaskId !== null;
  const syncDisabled =
    !__DEV__ || !taskList || connectionStatus !== 'online' || syncingNow;
  const syncStatus = !__DEV__
    ? 'Sync unavailable in this build'
    : syncingNow
    ? 'Syncing…'
    : syncUnavailable && connectionStatus === 'online'
    ? 'Sync service unavailable'
    : connectionLabels[connectionStatus];

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          Settings
        </Text>

        {loadError && (
          <View style={styles.panel}>
            <Text accessibilityRole="alert" style={styles.preferenceError}>
              Could not load preferences.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={reloadPreferences}
              style={styles.action}
            >
              <Text style={styles.actionText}>Retry loading preferences</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <Palette size={20} color={colors.primary} />
            <Text accessibilityRole="header" style={styles.heading}>
              Appearance
            </Text>
          </View>
          <View accessibilityRole="radiogroup" style={styles.modeRow}>
            {APPEARANCE_MODES.map(mode => (
              <Pressable
                key={mode}
                accessibilityRole="radio"
                accessibilityState={{
                  checked: preferences.appearance === mode,
                  disabled: preferencesDisabled,
                }}
                disabled={preferencesDisabled}
                onPress={() => savePreference({ appearance: mode })}
                style={[
                  styles.mode,
                  preferences.appearance === mode && styles.selectedMode,
                  preferencesDisabled && styles.disabled,
                ]}
              >
                <Text style={styles.label}>{mode}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <CalendarDays size={20} color={colors.primary} />
            <Text accessibilityRole="header" style={styles.heading}>
              Navigation and calendar
            </Text>
          </View>
          <PreferenceDropdown
            label="Start tab"
            options={startTabOptions}
            value={preferences.startTab}
            disabled={preferencesDisabled}
            onChange={startTab => savePreference({ startTab })}
          />
          <PreferenceDropdown
            label="Default Calendar view"
            options={calendarViewOptions}
            value={preferences.defaultCalendarView}
            disabled={preferencesDisabled}
            onChange={defaultCalendarView =>
              savePreference({ defaultCalendarView })
            }
          />
          <PreferenceDropdown
            label="Week starts on"
            options={weekStartOptions}
            value={preferences.weekStartsOn}
            disabled={preferencesDisabled}
            onChange={weekStartsOn => savePreference({ weekStartsOn })}
          />
        </View>

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <ListChecks size={20} color={colors.primary} />
            <Text accessibilityRole="header" style={styles.heading}>
              Task defaults
            </Text>
          </View>
          <PreferenceDropdown
            label="Default task sort"
            options={sortOptions}
            value={preferences.defaultTaskSort}
            disabled={preferencesDisabled}
            onChange={defaultTaskSort => savePreference({ defaultTaskSort })}
          />
          <PreferenceDropdown
            label="Default priority"
            options={priorityOptions}
            value={preferences.defaultPriority}
            disabled={preferencesDisabled}
            onChange={defaultPriority => savePreference({ defaultPriority })}
          />
          <PreferenceDropdown
            label="Default list"
            options={listOptions}
            value={preferences.defaultList}
            disabled={preferencesDisabled}
            onChange={defaultList => savePreference({ defaultList })}
          />
          <PreferenceDropdown
            label="Default reminder"
            options={reminderOptions}
            value={preferences.defaultReminder}
            disabled={preferencesDisabled}
            onChange={defaultReminder => savePreference({ defaultReminder })}
          />
        </View>

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <Bell size={20} color={colors.primary} />
            <Text accessibilityRole="header" style={styles.heading}>
              Notifications
            </Text>
          </View>
          <View style={[styles.infoRow, styles.switchRow]}>
            <View style={styles.switchLabel}>
              <Text style={styles.label}>Task reminders</Text>
              <Text style={styles.secondaryText}>On this device</Text>
            </View>
            <Switch
              accessibilityLabel="Task reminders"
              disabled={preferencesDisabled}
              value={preferences.remindersEnabled}
              onValueChange={remindersEnabled =>
                savePreference({ remindersEnabled }, remindersEnabled)
              }
              trackColor={{ true: colors.primary }}
            />
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.label}>Notification permission</Text>
            <Text accessibilityLiveRegion="polite" style={styles.secondaryText}>
              {permission}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={openDeviceSettings}
            style={styles.action}
          >
            <Text style={styles.actionText}>Open device settings</Text>
            <ChevronRight color={colors.primary} size={18} />
          </Pressable>
        </View>

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <RefreshCw size={20} color={colors.primary} />
            <Text accessibilityRole="header" style={styles.heading}>
              Task sync
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.label}>Status</Text>
            <Text accessibilityLiveRegion="polite" style={styles.secondaryText}>
              {syncStatus}
            </Text>
          </View>
          {taskList && (
            <View style={styles.infoRow}>
              <Text style={styles.label}>Queued changes</Text>
              <Text style={styles.secondaryText}>
                {`${taskList.sync.pending.toLocaleString()} pending · ${taskList.sync.failed.toLocaleString()} failed`}
              </Text>
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: syncDisabled, busy: syncingNow }}
            disabled={syncDisabled}
            onPress={() => runSync(requestSync)}
            style={[styles.action, syncDisabled && styles.disabled]}
          >
            <Text style={styles.actionText}>Sync now</Text>
            <ChevronRight color={colors.primary} size={18} />
          </Pressable>
          {!!taskList?.sync.failed && (
            <Pressable
              accessibilityRole="button"
              disabled={!__DEV__ || syncingNow}
              onPress={() => runSync(retryFailedSync)}
              style={[
                styles.action,
                (!__DEV__ || syncingNow) && styles.disabled,
              ]}
            >
              <Text style={styles.actionText}>Retry failed sync</Text>
              <ChevronRight color={colors.primary} size={18} />
            </Pressable>
          )}
        </View>

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <Trash2 size={20} color={colors.danger} />
            <Text accessibilityRole="header" style={styles.heading}>
              Task data
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{
              disabled: deleteTasksDisabled,
              busy: deletingTasks,
            }}
            disabled={deleteTasksDisabled}
            onPress={confirmDeleteAll}
            style={[styles.action, deleteTasksDisabled && styles.disabled]}
          >
            <Text style={[styles.actionText, styles.destructiveActionText]}>
              {deletingTasks ? 'Deleting tasks…' : 'Delete all tasks'}
            </Text>
            <ChevronRight color={colors.danger} size={18} />
          </Pressable>
        </View>

        <View style={styles.panel}>
          <View style={styles.sectionTitle}>
            <Info size={20} color={colors.primary} />
            <Text accessibilityRole="header" style={styles.heading}>
              About TaskFlow
            </Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.label}>Project version</Text>
            <Text style={styles.secondaryText}>{projectVersion}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: preferencesDisabled }}
            disabled={preferencesDisabled}
            onPress={confirmReset}
            style={[styles.action, preferencesDisabled && styles.disabled]}
          >
            <Text style={styles.actionText}>Reset preferences</Text>
            <ChevronRight color={colors.primary} size={18} />
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

export default Settings;
