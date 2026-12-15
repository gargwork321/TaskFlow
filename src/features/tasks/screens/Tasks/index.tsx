import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  ArrowDownUp,
  Check,
  EllipsisVertical,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useModalTitleFocus } from '../../../../shared/accessibility/useModalTitleFocus';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import { createTasksStyles } from './styles';
import dummyTasks from '../../data/dummyTasks.json';
import type { Task, TaskPriority, TaskSyncStatus } from '../../domain/Task';
import CreateTask from '../CreateTask';
import TaskDetails from '../TaskDetails';
import { APP_COLORS } from '../../../../shared/constants/appConstants';
import {
  TASK_FILTERS,
  TASK_PRIORITIES,
  TASK_PRIORITY_COLORS,
  TASK_SYNC_STATUSES,
} from '../../constants/taskConstants';
import {
  createTask as createTaskInDatabase,
  deleteTask as deleteTaskFromDatabase,
  getTaskList,
  initializeTasksDatabase,
  retryFailedTaskSync,
  saveTask,
  updateTaskFields,
} from '../../data/tasksRepository';
import type { TaskListSnapshot } from '../../data/tasksRepository';
import { useTaskSync } from '../../sync/useTaskSync';
import type { ConnectionStatus } from '../../sync/useTaskSync';

type TaskFilter = (typeof TASK_FILTERS)[number];
type TasksStyles = ReturnType<typeof createTasksStyles>;
type MenuPosition = { top: number; right: number };

const emptyTaskList: Task[] = [];
const priorityFilterOptions = [null, ...TASK_PRIORITIES] as const;
const taskSortOptions = [
  { value: 'createdAt', label: 'Newest first' },
  { value: 'dueDate', label: 'Earliest due date' },
  { value: 'priority', label: 'Highest priority' },
] as const;
type TaskSortOption = (typeof taskSortOptions)[number];

const getSortTimestamp = (date: string | undefined, fallback: number) => {
  const timestamp = Date.parse(date ?? '');
  return Number.isNaN(timestamp) ? fallback : timestamp;
};

const compareByCreationDate = (first: Task, second: Task) =>
  getSortTimestamp(second.createdAt, Number.MIN_SAFE_INTEGER) -
  getSortTimestamp(first.createdAt, Number.MIN_SAFE_INTEGER);

const taskSortComparators: Record<
  TaskSortOption['value'],
  (first: Task, second: Task) => number
> = {
  createdAt: compareByCreationDate,
  dueDate: (first, second) =>
    getSortTimestamp(first.dueDate, Number.MAX_SAFE_INTEGER) -
      getSortTimestamp(second.dueDate, Number.MAX_SAFE_INTEGER) ||
    compareByCreationDate(first, second),
  priority: (first, second) =>
    TASK_PRIORITIES.indexOf(second.priority) -
      TASK_PRIORITIES.indexOf(first.priority) ||
    compareByCreationDate(first, second),
};

const formatChangeCount = (count: number) =>
  `${count} ${count === 1 ? 'change' : 'changes'}`;

const formatPriority = (priority: TaskPriority) =>
  priority.charAt(0).toUpperCase() + priority.slice(1);

const connectionLabels: Record<ConnectionStatus, string> = {
  unknown: 'Connection unknown',
  offline: 'Offline',
  online: 'Online',
};

const getSyncMessage = (
  summary: TaskListSnapshot['sync'],
  syncing: boolean,
  unavailable: boolean,
  online: boolean,
) => {
  if (syncing) {
    return 'Syncing changes…';
  }
  if (unavailable) {
    return 'Could not check sync status.';
  }
  if (summary.pending > 0) {
    const retryMessage = summary.retrying > 0 ? ' · Retry scheduled' : '';
    return `${formatChangeCount(summary.pending)} pending${retryMessage}`;
  }
  return online && summary.failed === 0 ? 'Sync up to date' : null;
};

const isTaskPriority = (value: string): value is TaskPriority =>
  TASK_PRIORITIES.some(priority => priority === value);
const isSyncStatus = (value: string): value is TaskSyncStatus =>
  TASK_SYNC_STATUSES.some(status => status === value);

const sampleTasks: Task[] = dummyTasks.map(task => {
  if (!isTaskPriority(task.priority) || !isSyncStatus(task.syncStatus)) {
    throw new Error(`Invalid task data for ${task.id}`);
  }

  return {
    ...task,
    priority: task.priority,
    syncStatus: task.syncStatus,
  };
});

const formatDueDate = (date: string) => {
  const dueDate = new Date(date);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);

  const isSameDay = (first: Date, second: Date) =>
    first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth() &&
    first.getDate() === second.getDate();

  if (isSameDay(dueDate, today)) {
    return 'Today';
  }
  if (isSameDay(dueDate, tomorrow)) {
    return 'Tomorrow';
  }
  return dueDate.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
};

const TaskItem = ({
  item,
  styles,
  onToggle,
  menuOpen,
  onOpenDetails,
  onMenuPress,
}: {
  item: Task;
  styles: TasksStyles;
  onToggle: () => void;
  menuOpen: boolean;
  onOpenDetails: () => void;
  onMenuPress: (position: MenuPosition) => void;
}) => {
  const priorityColor = TASK_PRIORITY_COLORS[item.priority];
  const priorityLabel = formatPriority(item.priority);
  const dueDateLabel = item.dueDate ? formatDueDate(item.dueDate) : null;
  const moreButtonRef = useRef<React.ComponentRef<typeof Pressable>>(null);
  const { width: windowWidth } = Dimensions.get('window');

  const measureMenuAnchor = () => {
    moreButtonRef.current?.measureInWindow((x, y, width, height) => {
      onMenuPress({
        top: y + height,
        right: Math.max(8, windowWidth - x - width),
      });
    });
  };

  return (
    <View style={styles.itemWrapper}>
      <View style={styles.itemContainer}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.isCompleted }}
          accessibilityLabel={item.title}
          onPress={onToggle}
          style={styles.completionButton}
        >
          <View
            style={[
              styles.completionIndicator,
              item.isCompleted && styles.completedIndicator,
            ]}
          >
            {item.isCompleted && <Text style={styles.completionCheck}>✓</Text>}
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View details for ${item.title}`}
          accessibilityValue={{
            text: dueDateLabel
              ? `${priorityLabel} priority, due ${dueDateLabel}`
              : `${priorityLabel} priority`,
          }}
          onPress={onOpenDetails}
          style={styles.taskContent}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.itemTitle,
              item.isCompleted && styles.completedTitle,
            ]}
          >
            {item.title}
          </Text>
          <View style={styles.taskMetadataRow}>
            <View style={styles.priorityMetadata}>
              <View
                style={[
                  styles.priorityMarker,
                  { backgroundColor: priorityColor },
                ]}
              />
              <Text style={[styles.priorityText, { color: priorityColor }]}>
                {priorityLabel}
              </Text>
            </View>
            {dueDateLabel && (
              <>
                <Text style={styles.metadataSeparator}>·</Text>
                <Text style={styles.taskMetadata}>{dueDateLabel}</Text>
              </>
            )}
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`More options for ${item.title}`}
          accessibilityState={{ expanded: menuOpen }}
          onPress={measureMenuAnchor}
          ref={moreButtonRef}
          style={styles.moreButton}
        >
          <EllipsisVertical color={styles.iconColor.color} size={20} />
        </Pressable>
      </View>
    </View>
  );
};

const Tasks = () => {
  const theme = useAppTheme();
  const styles = createTasksStyles(theme.colors);
  const [filter, setFilter] = useState<TaskFilter>('All');
  const [selectedPriorities, setSelectedPriorities] = useState<TaskPriority[]>(
    [],
  );
  const [searchText, setSearchText] = useState('');
  const [sortOption, setSortOption] = useState<TaskSortOption>(
    taskSortOptions[0],
  );
  const [showSortMenu, setShowSortMenu] = useState(false);
  const { titleRef: sortTitleRef, focusTitle: focusSortTitle } =
    useModalTitleFocus();
  const [taskList, setTaskList] = useState<TaskListSnapshot | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [detailsTaskId, setDetailsTaskId] = useState<string | null>(null);
  const [returnToDetailsAfterEdit, setReturnToDetailsAfterEdit] =
    useState(false);
  const [openMenuTaskId, setOpenMenuTaskId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const { height: windowHeight } = Dimensions.get('window');
  const tasks = taskList?.tasks ?? emptyTaskList;
  const detailsTask = tasks.find(task => task.id === detailsTaskId) ?? null;
  const menuTask = tasks.find(task => task.id === openMenuTaskId) ?? null;

  const updateTaskList = useCallback((snapshot: TaskListSnapshot) => {
    setTaskList(snapshot);
    setLoadError(false);
    setDetailsTaskId(current =>
      current && snapshot.tasks.some(task => task.id === current)
        ? current
        : null,
    );
    setOpenMenuTaskId(current =>
      current && snapshot.tasks.some(task => task.id === current)
        ? current
        : null,
    );
  }, []);
  const { connectionStatus, syncingTaskId, syncUnavailable, requestSync } =
    useTaskSync(taskList !== null, updateTaskList);
  const syncing = syncingTaskId !== null;
  const syncMessage = taskList
    ? getSyncMessage(
        taskList.sync,
        syncing,
        syncUnavailable,
        connectionStatus === 'online',
      )
    : null;
  const connectionLabel = connectionLabels[connectionStatus];
  const statusMessage = syncMessage
    ? `${connectionLabel} · ${syncMessage}`
    : connectionLabel;
  const failedCount = taskList?.sync.failed ?? 0;
  const loadingTasks = taskList === null && (!loadError || refreshing);

  useEffect(() => {
    let isMounted = true;
    initializeTasksDatabase(sampleTasks)
      .then(snapshot => {
        if (isMounted) {
          updateTaskList(snapshot);
        }
      })
      .catch(() => {
        if (isMounted) {
          setLoadError(true);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [updateTaskList]);

  const visibleTasks = useMemo(() => {
    const normalizedSearch = searchText.trim().toLowerCase();

    const filteredTasks = tasks.filter(task => {
      const matchesFilter =
        filter === 'All' ||
        (filter === 'Active' && !task.isCompleted) ||
        (filter === 'Completed' && task.isCompleted);
      const matchesSearch =
        task.title.toLowerCase().includes(normalizedSearch) ||
        (task.description ?? '').toLowerCase().includes(normalizedSearch);
      const matchesPriority =
        selectedPriorities.length === 0 ||
        selectedPriorities.includes(task.priority);

      return matchesFilter && matchesSearch && matchesPriority;
    });

    return filteredTasks.sort(taskSortComparators[sortOption.value]);
  }, [filter, searchText, selectedPriorities, sortOption, tasks]);

  const reportDatabaseError = (action: string, error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Unknown database error.';
    Alert.alert(`Could not ${action}`, message);
  };

  const reloadTaskList = async () => {
    try {
      updateTaskList(await getTaskList());
    } catch {
      setLoadError(true);
    }
  };

  const retrySync = async () => {
    try {
      await retryFailedTaskSync();
      await reloadTaskList();
      requestSync();
    } catch (error) {
      reportDatabaseError('retry sync', error);
    }
  };

  const toggleTask = async (taskId: string) => {
    const task = tasks.find(currentTask => currentTask.id === taskId);
    if (!task) {
      return;
    }
    try {
      await updateTaskFields(taskId, { isCompleted: !task.isCompleted });
      await reloadTaskList();
    } catch (error) {
      reportDatabaseError('update task', error);
    }
  };

  const refreshTasks = async () => {
    setRefreshing(true);
    try {
      updateTaskList(await initializeTasksDatabase(sampleTasks));
      requestSync();
    } catch {
      setLoadError(true);
    } finally {
      setRefreshing(false);
    }
  };

  const clearFilters = () => {
    setFilter('All');
    setSelectedPriorities([]);
    setSearchText('');
  };

  const addTask = async (task: Task) => {
    try {
      await createTaskInDatabase(task);
      await reloadTaskList();
      clearFilters();
      setShowCreateTask(false);
    } catch (error) {
      reportDatabaseError('save task', error);
    }
  };

  const updateTask = async (task: Task) => {
    try {
      await saveTask(task);
      await reloadTaskList();
      setEditingTask(null);
      if (returnToDetailsAfterEdit) {
        setDetailsTaskId(task.id);
        setReturnToDetailsAfterEdit(false);
      }
    } catch (error) {
      reportDatabaseError('save task', error);
    }
  };

  const closeTaskForm = () => {
    setShowCreateTask(false);
    setEditingTask(null);
    setReturnToDetailsAfterEdit(false);
  };

  const confirmDeleteTask = (task: Task, closeDetails = false) => {
    setOpenMenuTaskId(null);
    Alert.alert(
      'Delete task',
      `Are you sure you want to delete "${task.title}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            deleteTaskFromDatabase(task.id)
              .then(reloadTaskList)
              .then(() => {
                if (closeDetails) {
                  setDetailsTaskId(null);
                }
              })
              .catch(error => reportDatabaseError('delete task', error));
          },
        },
      ],
    );
  };

  const duplicateTask = async (task: Task) => {
    const now = new Date().toISOString();
    const duplicate: Task = {
      ...task,
      id: `task-${Date.now()}`,
      title: `${task.title} (copy)`,
      isCompleted: false,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    };
    try {
      await createTaskInDatabase(duplicate);
      await reloadTaskList();
      setDetailsTaskId(null);
    } catch (error) {
      reportDatabaseError('duplicate task', error);
    }
  };

  const updateTaskDetails = async (taskId: string, updates: Partial<Task>) => {
    try {
      await updateTaskFields(taskId, updates);
      await reloadTaskList();
    } catch (error) {
      reportDatabaseError('update task', error);
    }
  };

  const togglePriorityFilter = (priority: TaskPriority | null) => {
    if (priority === null) {
      setSelectedPriorities([]);
      return;
    }

    setSelectedPriorities(current =>
      current.includes(priority)
        ? current.filter(value => value !== priority)
        : [...current, priority],
    );
  };

  const closeTaskMenu = () => {
    setOpenMenuTaskId(null);
    setMenuPosition(null);
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.headerTitle}>
          TaskFlow
        </Text>
      </View>

      <View style={styles.filters}>
        {TASK_FILTERS.map(option => {
          const selected = filter === option;
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setFilter(option)}
              style={[
                styles.filterButton,
                styles.statusFilterButton,
                selected && styles.selectedFilter,
              ]}
            >
              <Text
                style={[
                  styles.filterText,
                  selected && styles.selectedFilterText,
                ]}
              >
                {option}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search color={styles.searchIcon.color} size={20} />
          <TextInput
            accessibilityLabel="Search tasks"
            style={styles.searchInput}
            placeholder="Search tasks..."
            placeholderTextColor={theme.colors.secondaryText}
            value={searchText}
            onChangeText={setSearchText}
            returnKeyType="search"
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sort tasks"
          accessibilityState={{ expanded: showSortMenu }}
          accessibilityValue={{ text: sortOption.label }}
          onPress={() => {
            Keyboard.dismiss();
            setShowSortMenu(true);
          }}
          style={[styles.filterButton, styles.sortButton]}
        >
          <ArrowDownUp color={theme.colors.secondaryText} size={18} />
          <Text style={styles.filterText}>Sort</Text>
        </Pressable>
      </View>

      <View style={styles.priorityFilters}>
        {priorityFilterOptions.map(priority => {
          const label =
            priority === null ? 'All priorities' : formatPriority(priority);
          const selected =
            priority === null
              ? selectedPriorities.length === 0
              : selectedPriorities.includes(priority);
          return (
            <Pressable
              key={priority ?? 'all'}
              accessibilityRole="button"
              accessibilityLabel={
                priority === null ? label : `${label} priority`
              }
              accessibilityState={{ selected }}
              onPress={() => togglePriorityFilter(priority)}
              style={[
                styles.filterButton,
                styles.priorityFilterButton,
                selected && styles.selectedFilter,
              ]}
            >
              <Text
                style={[
                  styles.filterText,
                  selected && styles.selectedFilterText,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {loadError && !refreshing && (
        <View style={styles.feedbackPanel}>
          <Text
            accessibilityRole="alert"
            style={[
              styles.feedbackText,
              styles.feedbackError,
              styles.feedbackBody,
            ]}
          >
            {taskList ? 'Could not refresh tasks.' : 'Could not load tasks.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading tasks"
            onPress={refreshTasks}
            style={styles.feedbackAction}
          >
            <Text style={styles.feedbackActionText}>Retry</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.feedbackPanel}>
        <View style={styles.feedbackBody}>
          <View style={styles.feedbackLine}>
            {syncing && (
              <ActivityIndicator size="small" color={theme.colors.primary} />
            )}
            <Text
              accessibilityLiveRegion="polite"
              style={[
                styles.feedbackText,
                syncUnavailable && !syncing && styles.feedbackError,
              ]}
            >
              {statusMessage}
            </Text>
          </View>
          {failedCount > 0 && (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.feedbackText, styles.feedbackError]}
            >
              {formatChangeCount(failedCount)} failed to sync
            </Text>
          )}
        </View>
        {failedCount > 0 && (
          <Pressable
            accessibilityRole="button"
            onPress={retrySync}
            style={styles.feedbackAction}
          >
            <Text style={styles.feedbackActionText}>Retry failed sync</Text>
          </Pressable>
        )}
      </View>

      <FlatList
        contentContainerStyle={styles.listContent}
        data={visibleTasks}
        keyExtractor={item => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refreshTasks}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
        renderItem={({ item }) => (
          <TaskItem
            item={item}
            styles={styles}
            onToggle={() => toggleTask(item.id)}
            menuOpen={openMenuTaskId === item.id}
            onMenuPress={position => {
              if (openMenuTaskId === item.id) {
                setOpenMenuTaskId(null);
                setMenuPosition(null);
              } else {
                setOpenMenuTaskId(item.id);
                setMenuPosition(position);
              }
            }}
            onOpenDetails={() => {
              setOpenMenuTaskId(null);
              setMenuPosition(null);
              setDetailsTaskId(item.id);
            }}
          />
        )}
        ListEmptyComponent={
          loadingTasks ? (
            <View style={styles.emptyState} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={theme.colors.primary} />
              <Text style={styles.emptyMessage}>Loading tasks…</Text>
            </View>
          ) : taskList ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyMessage}>
                {tasks.length === 0 ? 'No tasks yet' : 'No matching tasks'}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={
                  tasks.length === 0
                    ? () => setShowCreateTask(true)
                    : clearFilters
                }
                style={styles.feedbackAction}
              >
                <Text style={styles.feedbackActionText}>
                  {tasks.length === 0 ? 'Add task' : 'Clear filters'}
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }
        showsVerticalScrollIndicator={false}
      />

      {tasks.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add task"
          onPress={() => setShowCreateTask(true)}
          style={styles.addButton}
        >
          <Plus color="#FFFFFF" size={30} strokeWidth={2.5} />
        </Pressable>
      )}
      <Modal
        animationType="fade"
        onRequestClose={() => setShowSortMenu(false)}
        onShow={focusSortTitle}
        transparent
        visible={showSortMenu}
      >
        <View style={styles.sortOverlay}>
          <Pressable
            accessible={false}
            focusable={false}
            importantForAccessibility="no"
            onPress={() => setShowSortMenu(false)}
            style={styles.menuBackdrop}
          />
          <View accessibilityViewIsModal style={styles.sortMenu}>
            <Text
              ref={sortTitleRef}
              accessibilityRole="header"
              style={styles.sortMenuTitle}
            >
              Sort tasks
            </Text>
            {taskSortOptions.map(option => {
              const selected = option.value === sortOption.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    setSortOption(option);
                    setShowSortMenu(false);
                  }}
                  style={styles.sortMenuOption}
                >
                  <Text style={styles.taskMenuText}>{option.label}</Text>
                  {selected && <Check color={theme.colors.primary} size={18} />}
                </Pressable>
              );
            })}
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowSortMenu(false)}
              style={styles.sortMenuOption}
            >
              <Text style={styles.taskMenuText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal
        animationType="fade"
        onRequestClose={closeTaskMenu}
        statusBarTranslucent
        transparent
        visible={menuTask !== null && menuPosition !== null}
      >
        <View style={styles.menuOverlay}>
          <Pressable
            accessible={false}
            focusable={false}
            importantForAccessibility="no"
            onPress={closeTaskMenu}
            style={styles.menuBackdrop}
          />
          {menuTask && menuPosition && (
            <View
              accessibilityViewIsModal
              style={[
                styles.taskMenu,
                {
                  right: menuPosition.right,
                  top: Math.max(
                    8,
                    Math.min(menuPosition.top, windowHeight - 205),
                  ),
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  closeTaskMenu();
                  setDetailsTaskId(menuTask.id);
                }}
                style={styles.taskMenuItem}
              >
                <FileText color={styles.iconColor.color} size={17} />
                <Text style={styles.taskMenuText}>View Details</Text>
              </Pressable>
              <View style={styles.taskMenuDivider} />
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  closeTaskMenu();
                  setReturnToDetailsAfterEdit(false);
                  setEditingTask(menuTask);
                }}
                style={styles.taskMenuItem}
              >
                <Pencil color={styles.iconColor.color} size={17} />
                <Text style={styles.taskMenuText}>Edit</Text>
              </Pressable>
              <View style={styles.taskMenuDivider} />
              <Pressable
                accessibilityRole="button"
                onPress={() => confirmDeleteTask(menuTask)}
                style={styles.taskMenuItem}
              >
                <Trash2 color={APP_COLORS.danger} size={17} />
                <Text style={styles.deleteMenuText}>Delete</Text>
              </Pressable>
              <View style={styles.taskMenuDivider} />
              <Pressable
                accessibilityRole="button"
                onPress={closeTaskMenu}
                style={styles.taskMenuItem}
              >
                <Text style={styles.taskMenuText}>Cancel</Text>
              </Pressable>
            </View>
          )}
        </View>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={closeTaskForm}
        presentationStyle="fullScreen"
        visible={showCreateTask || editingTask !== null || detailsTask !== null}
      >
        {detailsTask ? (
          <TaskDetails
            key={`details-${detailsTask.id}`}
            task={detailsTask}
            isSyncing={syncingTaskId === detailsTask.id}
            onBack={() => setDetailsTaskId(null)}
            onEdit={() => {
              setReturnToDetailsAfterEdit(true);
              setEditingTask(detailsTask);
              setDetailsTaskId(null);
            }}
            onDelete={() => confirmDeleteTask(detailsTask, true)}
            onDuplicate={() => duplicateTask(detailsTask)}
            onToggleComplete={() =>
              updateTaskDetails(detailsTask.id, {
                isCompleted: !detailsTask.isCompleted,
              })
            }
            onMoveTo={list => updateTaskDetails(detailsTask.id, { list })}
            onSetReminder={reminder =>
              updateTaskDetails(detailsTask.id, { reminder })
            }
          />
        ) : (
          <CreateTask
            key={editingTask?.id ?? 'new-task'}
            initialTask={editingTask ?? undefined}
            onCancel={closeTaskForm}
            onSave={editingTask ? updateTask : addTask}
          />
        )}
      </Modal>
    </SafeAreaView>
  );
};

export default Tasks;
