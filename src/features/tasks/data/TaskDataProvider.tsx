import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { syncTaskReminders } from '../reminders/taskReminders';
import { useTaskSync } from '../sync/useTaskSync';
import { useAppPreferences } from './AppPreferencesProvider';
import { sampleTasks } from './sampleTasks';
import {
  initializeTasksDatabase,
  retryFailedTaskSync,
  type TaskListSnapshot,
} from './tasksRepository';

type TaskData = ReturnType<typeof useTaskSync> & {
  taskList: TaskListSnapshot | null;
  loadError: boolean;
  reloadTasks: () => Promise<void>;
  retryFailedSync: () => Promise<void>;
};

const TaskDataContext = createContext<TaskData | null>(null);

export const useTaskData = () => {
  const data = useContext(TaskDataContext);
  if (!data) {
    throw new Error('TaskDataProvider is required.');
  }
  return data;
};

export const TaskDataProvider = ({ children }: PropsWithChildren) => {
  const {
    preferences: { remindersEnabled },
    ready,
  } = useAppPreferences();
  const [taskList, setTaskList] = useState<TaskListSnapshot | null>(null);
  const [loadError, setLoadError] = useState(false);
  const loadVersion = useRef(0);
  const applySnapshot = useCallback((snapshot: TaskListSnapshot) => {
    setTaskList(snapshot);
    setLoadError(false);
  }, []);

  const reloadTasks = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const snapshot = await initializeTasksDatabase(sampleTasks);
      if (version === loadVersion.current) {
        applySnapshot(snapshot);
      }
    } catch {
      if (version === loadVersion.current) {
        setLoadError(true);
      }
    }
  }, [applySnapshot]);

  const sync = useTaskSync(taskList !== null, applySnapshot);

  const retryFailedSync = async () => {
    await retryFailedTaskSync();
    await reloadTasks();
    await sync.requestSync();
  };

  useEffect(() => {
    reloadTasks();
    return () => {
      loadVersion.current += 1;
    };
  }, [reloadTasks]);

  useEffect(() => {
    if (!ready || (remindersEnabled && !taskList)) {
      return;
    }
    const updateReminders = () =>
      syncTaskReminders(taskList?.tasks ?? [], remindersEnabled);
    updateReminders();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        updateReminders();
      }
    });
    return () => subscription.remove();
  }, [ready, remindersEnabled, taskList]);

  return (
    <TaskDataContext.Provider
      value={{ ...sync, taskList, loadError, reloadTasks, retryFailedSync }}
    >
      {children}
    </TaskDataContext.Provider>
  );
};
