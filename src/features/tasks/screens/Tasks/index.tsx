import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import {
  ActivityIndicator,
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
  ChevronDown,
  ClipboardList,
  EllipsisVertical,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Dropdown } from 'react-native-element-dropdown';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useModalTitleFocus } from '../../../../shared/accessibility/useModalTitleFocus';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import { createTasksStyles } from './styles';
import { useAppPreferences } from '../../data/AppPreferencesProvider';
import { useTaskData } from '../../data/TaskDataProvider';
import type { Task, TaskPriority } from '../../domain/Task';
import CreateTask from '../CreateTask';
import TaskDetailsModal from '../TaskDetails/TaskDetailsModal';
import { confirmDeleteTask, reportDatabaseError } from '../taskActions';
import { APP_COLORS } from '../../../../shared/constants/appConstants';
import {
  TASK_FILTERS,
  TASK_LISTS,
  TASK_PRIORITIES,
  TASK_PRIORITY_COLORS,
  TASK_SORT_OPTIONS,
  type TaskSort,
} from '../../constants/taskConstants';
import {
  createTask as createTaskInDatabase,
  saveTask,
  updateTaskFields,
} from '../../data/tasksRepository';
import type { TaskListSnapshot } from '../../data/tasksRepository';
import type { ConnectionStatus } from '../../sync/useTaskSync';

type TaskFilter = (typeof TASK_FILTERS)[number];
type TasksStyles = ReturnType<typeof createTasksStyles>;
type MenuPosition = { top: number; right: number };

const emptyTaskList: Task[] = [];
const priorityFilterOptions = [null, ...TASK_PRIORITIES] as const;
const dueDateChoices = [
  { value: 'all', label: 'Any due date' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today' },
  { value: 'scheduled', label: 'Has a due date' },
  { value: 'none', label: 'No due date' },
] as const;

type DueDateFilter = (typeof dueDateChoices)[number]['value'];
const dueDateOptions = [...dueDateChoices];

const listKey = (list?: string) => {
  const name = list?.trim();
  return name ? `list:${name}` : 'none';
};

const getSortTimestamp = (date: string | undefined, fallback: number) => {
  const timestamp = Date.parse(date ?? '');
  return Number.isNaN(timestamp) ? fallback : timestamp;
};

const compareByCreationDate = (first: Task, second: Task) =>
  getSortTimestamp(second.createdAt, Number.MIN_SAFE_INTEGER) -
  getSortTimestamp(first.createdAt, Number.MIN_SAFE_INTEGER);

const taskSortComparators: Record<
  TaskSort,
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
  const [listFilter, setListFilter] = useState('all');
  const [dueDateFilter, setDueDateFilter] = useState<DueDateFilter>('all');
  const [now, setNow] = useState(Date.now);
  const {
    preferences: { defaultTaskSort },
  } = useAppPreferences();
  const [sortOption, setSortOption] = useState(defaultTaskSort);

  useEffect(() => {
    setSortOption(defaultTaskSort);
  }, [defaultTaskSort]);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const { titleRef: sortTitleRef, focusTitle: focusSortTitle } =
    useModalTitleFocus();
  const [refreshing, setRefreshing] = useState(false);
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [detailsTaskId, setDetailsTaskId] = useState<string | null>(null);
  const [openMenuTaskId, setOpenMenuTaskId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const { height: windowHeight } = Dimensions.get('window');
  const {
    taskList,
    loadError,
    connectionStatus,
    syncingTaskId,
    syncUnavailable,
    requestSync,
    retryFailedSync,
    reloadTasks: reloadTaskList,
  } = useTaskData();
  const tasks = taskList?.tasks ?? emptyTaskList;
  const detailsTask = tasks.find(task => task.id === detailsTaskId) ?? null;
  const menuTask = tasks.find(task => task.id === openMenuTaskId) ?? null;

  useEffect(() => {
    if (taskList && !detailsTask) {
      setDetailsTaskId(null);
    }
    if (taskList && !menuTask) {
      setOpenMenuTaskId(null);
    }
  }, [taskList, detailsTask, menuTask]);

  useFocusEffect(
    useCallback(() => {
      if (dueDateFilter !== 'overdue' && dueDateFilter !== 'today') {
        return;
      }
      setNow(Date.now());
      const timer = setInterval(() => setNow(Date.now()), 60_000);
      return () => clearInterval(timer);
    }, [dueDateFilter]),
  );

  const listOptions = useMemo(() => {
    const names = new Set<string>(TASK_LISTS);
    for (const task of tasks) {
      const name = task.list?.trim();
      if (name) {
        names.add(name);
      }
    }
    if (listFilter.startsWith('list:')) {
      names.add(listFilter.slice(5));
    }
    return [
      { value: 'all', label: 'All lists' },
      { value: 'none', label: 'No list' },
      ...[...names].map(label => ({ value: listKey(label), label })),
    ];
  }, [tasks, listFilter]);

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
  const showEmptyTasks = taskList !== null && tasks.length === 0;
  const showSyncStatus =
    !showEmptyTasks ||
    connectionStatus === 'offline' ||
    syncing ||
    syncUnavailable ||
    failedCount > 0 ||
    (taskList?.sync.pending ?? 0) > 0;

  const visibleTasks = useMemo(() => {
    const normalizedSearch = searchText.trim().toLowerCase();
    const day = new Date(now);
    const today = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
    ).getTime();
    const tomorrow = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate() + 1,
    ).getTime();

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

      const matchesList =
        listFilter === 'all' || listKey(task.list) === listFilter;
      const due = Date.parse(task.dueDate ?? '');
      const matchesDueDate =
        dueDateFilter === 'all' ||
        (dueDateFilter === 'overdue' && !task.isCompleted && due < now) ||
        (dueDateFilter === 'today' && due >= today && due < tomorrow) ||
        (dueDateFilter === 'scheduled' && Number.isFinite(due)) ||
        (dueDateFilter === 'none' && !Number.isFinite(due));

      return (
        matchesFilter &&
        matchesSearch &&
        matchesPriority &&
        matchesList &&
        matchesDueDate
      );
    });

    return filteredTasks.sort(taskSortComparators[sortOption]);
  }, [
    dueDateFilter,
    filter,
    listFilter,
    now,
    searchText,
    selectedPriorities,
    sortOption,
    tasks,
  ]);

  const retrySync = async () => {
    try {
      await retryFailedSync();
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
      await reloadTaskList();
      requestSync();
    } finally {
      setRefreshing(false);
    }
  };

  const clearFilters = () => {
    setFilter('All');
    setSelectedPriorities([]);
    setSearchText('');
    setListFilter('all');
    setDueDateFilter('all');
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
    } catch (error) {
      reportDatabaseError('save task', error);
    }
  };

  const closeTaskForm = () => {
    setShowCreateTask(false);
    setEditingTask(null);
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
      {!showEmptyTasks && (
        <>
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
              accessibilityValue={{
                text: TASK_SORT_OPTIONS.find(
                  option => option.value === sortOption,
                )?.label,
              }}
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

          <View style={styles.scopeFilters}>
            <Dropdown
              accessibilityLabel="Filter by list"
              data={listOptions}
              value={listFilter}
              labelField="label"
              valueField="value"
              onChange={item => setListFilter(item.value)}
              style={[
                styles.scopeFilter,
                listFilter !== 'all' && styles.selectedFilter,
              ]}
              containerStyle={styles.filterDropdown}
              activeColor={theme.colors.background}
              itemTextStyle={styles.filterText}
              selectedTextStyle={[
                styles.filterText,
                listFilter !== 'all' && styles.selectedFilterText,
              ]}
              renderRightIcon={() => (
                <ChevronDown
                  color={
                    listFilter === 'all'
                      ? theme.colors.secondaryText
                      : '#FFFFFF'
                  }
                  size={17}
                />
              )}
            />
            <Dropdown
              accessibilityLabel="Filter by due date"
              data={dueDateOptions}
              value={dueDateFilter}
              labelField="label"
              valueField="value"
              onChange={item => setDueDateFilter(item.value)}
              style={[
                styles.scopeFilter,
                dueDateFilter !== 'all' && styles.selectedFilter,
              ]}
              containerStyle={styles.filterDropdown}
              activeColor={theme.colors.background}
              itemTextStyle={styles.filterText}
              selectedTextStyle={[
                styles.filterText,
                dueDateFilter !== 'all' && styles.selectedFilterText,
              ]}
              renderRightIcon={() => (
                <ChevronDown
                  color={
                    dueDateFilter === 'all'
                      ? theme.colors.secondaryText
                      : '#FFFFFF'
                  }
                  size={17}
                />
              )}
            />
          </View>
        </>
      )}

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

      {showSyncStatus && (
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
      )}

      <FlatList
        contentContainerStyle={
          showEmptyTasks ? styles.emptyListContent : styles.listContent
        }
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
          ) : showEmptyTasks ? (
            <View style={styles.firstTaskState}>
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={styles.firstTaskArtwork}
              >
                <ClipboardList
                  color={theme.colors.primary}
                  size={59}
                  strokeWidth={1.7}
                />
                <View style={styles.firstTaskBadge}>
                  <Check color="#FFFFFF" size={19} strokeWidth={2.5} />
                </View>
              </View>
              <Text accessibilityRole="header" style={styles.firstTaskTitle}>
                No tasks yet
              </Text>
              <Text style={styles.firstTaskDescription}>
                Add your first task to get started.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowCreateTask(true)}
                style={({ pressed }) => [
                  styles.firstTaskButton,
                  pressed && styles.firstTaskButtonPressed,
                ]}
              >
                <Text style={styles.firstTaskButtonText}>Add task</Text>
              </Pressable>
            </View>
          ) : taskList ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyMessage}>No matching tasks</Text>
              <Pressable
                accessibilityRole="button"
                onPress={clearFilters}
                style={styles.feedbackAction}
              >
                <Text style={styles.feedbackActionText}>Clear filters</Text>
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
            {TASK_SORT_OPTIONS.map(option => {
              const selected = option.value === sortOption;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    setSortOption(option.value);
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
                onPress={() => {
                  closeTaskMenu();
                  confirmDeleteTask(menuTask, reloadTaskList);
                }}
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
        visible={showCreateTask || editingTask !== null}
      >
        <CreateTask
          key={editingTask?.id ?? 'new-task'}
          initialTask={editingTask ?? undefined}
          onCancel={closeTaskForm}
          onSave={editingTask ? updateTask : addTask}
        />
      </Modal>
      {detailsTask && (
        <TaskDetailsModal
          key={detailsTask.id}
          task={detailsTask}
          backLabel="Back to tasks"
          isSyncing={syncingTaskId === detailsTask.id}
          onClose={() => setDetailsTaskId(null)}
          onTaskChanged={reloadTaskList}
        />
      )}
    </SafeAreaView>
  );
};

export default Tasks;
