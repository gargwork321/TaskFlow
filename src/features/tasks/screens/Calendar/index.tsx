import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Check, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import {
  CALENDAR_VIEWS,
  getCalendarWeek,
  TASK_FILTERS,
  TASK_PRIORITY_COLORS,
} from '../../constants/taskConstants';
import { useAppPreferences } from '../../data/AppPreferencesProvider';
import { useTaskData } from '../../data/TaskDataProvider';
import { createTask } from '../../data/tasksRepository';
import type { Task } from '../../domain/Task';
import { upcomingRecurrenceDates } from '../../domain/taskRecurrence';
import CreateTask from '../CreateTask';
import { reportDatabaseError } from '../taskActions';
import TaskDetailsModal from '../TaskDetails/TaskDetailsModal';
import { createCalendarStyles } from './styles';

const calendarViews = [...CALENDAR_VIEWS, 'Overdue', 'Unscheduled'] as const;
type CalendarView = (typeof calendarViews)[number];
type TaskFilter = (typeof TASK_FILTERS)[number];

type AgendaItem = { task: Task; due?: Date; upcoming?: boolean };
type ScheduledTask = AgendaItem & { due: Date };

const emptyAgenda: ScheduledTask[] = [];

// Use local days so tasks follow the date shown by the editor in this time zone.
const dayKey = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime();

const offsetDays = (date: Date, offset: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, 12);

const shortDate = (date: Date) =>
  date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const fullDate = (date: Date) =>
  date.toLocaleDateString(undefined, { dateStyle: 'full' });

const formatTaskCount = (count: number) =>
  `${count} ${count === 1 ? 'task' : 'tasks'} due`;

const Calendar = () => {
  const { colors } = useAppTheme();
  const styles = createCalendarStyles(colors);
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [today, setToday] = useState(() => new Date());
  const {
    preferences: { defaultCalendarView, weekStartsOn },
  } = useAppPreferences();
  const [view, setView] = useState<CalendarView>(defaultCalendarView);
  const { weekdays, weekdayIndex } = getCalendarWeek(weekStartsOn);
  useEffect(() => {
    setView(defaultCalendarView);
  }, [defaultCalendarView]);
  const [filter, setFilter] = useState<TaskFilter>('All');
  const [newTaskDate, setNewTaskDate] = useState<Date | null>(null);
  const [detailsTaskId, setDetailsTaskId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { taskList, loadError, syncingTaskId, reloadTasks, requestSync } =
    useTaskData();
  const tasks = taskList?.tasks;
  const detailsTask = tasks?.find(task => task.id === detailsTaskId);
  const weekly = view === 'Week';
  const calendarView = weekly || view === 'Month';
  const overdue = view === 'Overdue';
  const emptyPeriod = weekly ? 'this week' : 'on this date';
  const taskKind = filter === 'All' ? '' : `${filter.toLowerCase()} `;

  useFocusEffect(
    useCallback(() => {
      setToday(new Date());
      reloadTasks();
      const timer = setInterval(() => setToday(new Date()), 60_000);
      return () => clearInterval(timer);
    }, [reloadTasks]),
  );

  useEffect(() => {
    if (detailsTaskId && tasks && !detailsTask) {
      setDetailsTaskId(null);
    }
  }, [detailsTaskId, detailsTask, tasks]);

  const refreshTasks = async () => {
    setRefreshing(true);
    try {
      await reloadTasks();
      requestSync();
    } finally {
      setRefreshing(false);
    }
  };

  const closeTaskForm = () => setNewTaskDate(null);

  const addTask = async (task: Task) => {
    try {
      await createTask(task);
      await reloadTasks();
      setFilter(current => (current === 'Completed' ? 'All' : current));
      closeTaskForm();
    } catch (error) {
      reportDatabaseError('save task', error);
    }
  };

  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth();
  const firstDay = new Date(year, month, 1, 12);
  const weekStart = offsetDays(selectedDate, -weekdayIndex(selectedDate));
  const rangeStart = weekly ? weekStart : firstDay;
  const rangeEnd = weekly
    ? offsetDays(weekStart, 7)
    : new Date(year, month + 1, 1, 12);
  const rangeStartTime = new Date(rangeStart).setHours(0, 0, 0, 0);
  const rangeEndTime = new Date(rangeEnd).setHours(0, 0, 0, 0);

  const { tasksByDay, overdueTasks, unscheduledTasks } = useMemo(() => {
    const grouped = new Map<number, ScheduledTask[]>();
    const past: ScheduledTask[] = [];
    const unscheduled: AgendaItem[] = [];
    const addToDay = (item: ScheduledTask) => {
      const key = dayKey(item.due);
      const day = grouped.get(key);
      if (day) {
        day.push(item);
      } else {
        grouped.set(key, [item]);
      }
    };
    const start = new Date(rangeStartTime);
    const end = new Date(rangeEndTime);
    for (const task of tasks ?? []) {
      const due = new Date(task.dueDate ?? '');
      if (Number.isNaN(due.getTime())) {
        if (!task.isCompleted) {
          unscheduled.push({ task });
        }
        continue;
      }
      if (!task.isCompleted && due < today) {
        past.push({ task, due });
      }
      if (
        (filter === 'Active' && task.isCompleted) ||
        (filter === 'Completed' && !task.isCompleted)
      ) {
        continue;
      }
      addToDay({ task, due });
      if (task.recurrence && !task.isCompleted) {
        for (const date of upcomingRecurrenceDates(
          due,
          task.recurrence,
          start,
          end,
        )) {
          addToDay({ task, due: date, upcoming: true });
        }
      }
    }
    const compareDue = (first: ScheduledTask, second: ScheduledTask) =>
      first.due.getTime() - second.due.getTime();
    for (const day of grouped.values()) {
      day.sort(compareDue);
    }
    return {
      tasksByDay: grouped,
      overdueTasks: past.sort(compareDue),
      unscheduledTasks: unscheduled,
    };
  }, [tasks, filter, rangeStartTime, rangeEndTime, today]);

  const firstWeekday = weekdayIndex(firstDay);
  const daysInMonth = new Date(year, month + 1, 0, 12).getDate();
  const weekDates = weekdays.map((_, index) => offsetDays(weekStart, index));
  const weeks = weekly
    ? [weekDates]
    : Array.from(
        { length: Math.ceil((firstWeekday + daysInMonth) / 7) },
        (_row, week) =>
          weekdays.map((_, index) => {
            const day = week * 7 + index - firstWeekday + 1;
            return day >= 1 && day <= daysInMonth
              ? new Date(year, month, day, 12)
              : null;
          }),
      );
  const todayKey = dayKey(today);
  const selectedDayKey = dayKey(selectedDate);
  const scheduledTasks = weekly
    ? weekDates.flatMap(date => tasksByDay.get(dayKey(date)) ?? emptyAgenda)
    : tasksByDay.get(selectedDayKey) ?? emptyAgenda;
  const selectedTasks = calendarView
    ? scheduledTasks
    : overdue
    ? overdueTasks
    : unscheduledTasks;
  const emptyMessage = calendarView
    ? `No ${taskKind}tasks due ${emptyPeriod}.`
    : overdue
    ? 'No overdue tasks.'
    : 'No unscheduled tasks.';

  const changePeriod = (offset: number) => {
    setSelectedDate(current => {
      if (weekly) {
        return offsetDays(current, offset * 7);
      }
      const targetMonth = current.getMonth() + offset;
      const targetYear = current.getFullYear();
      const targetDays = new Date(targetYear, targetMonth + 1, 0, 12).getDate();
      return new Date(
        targetYear,
        targetMonth,
        Math.min(current.getDate(), targetDays),
        12,
      );
    });
  };

  const jumpToToday = () => {
    const now = new Date();
    setToday(now);
    setSelectedDate(now);
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
      <FlatList<AgendaItem>
        accessibilityLabel="Calendar agenda"
        contentContainerStyle={styles.content}
        data={selectedTasks}
        keyExtractor={({ task, upcoming, due }) =>
          upcoming ? `${task.id}:${due?.getTime()}` : task.id
        }
        refreshControl={
          <RefreshControl
            colors={[colors.primary]}
            tintColor={colors.primary}
            refreshing={refreshing}
            onRefresh={refreshTasks}
          />
        }
        ListHeaderComponent={
          <>
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>
                Calendar
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Go to today"
                onPress={jumpToToday}
                style={styles.todayButton}
              >
                <Text style={styles.todayButtonText}>Today</Text>
              </Pressable>
            </View>

            <View style={styles.controls}>
              {calendarViews.map(option => (
                <Pressable
                  key={option}
                  accessibilityRole="button"
                  accessibilityLabel={option}
                  accessibilityState={{ selected: view === option }}
                  onPress={() => {
                    setToday(new Date());
                    setView(option);
                  }}
                  style={[
                    styles.control,
                    view === option && styles.selectedControl,
                  ]}
                >
                  <Text style={styles.todayButtonText}>
                    {option === 'Unscheduled' ? 'No date' : option}
                  </Text>
                </Pressable>
              ))}
            </View>

            {calendarView && (
              <View style={styles.monthCard}>
                <View style={styles.monthHeader}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      weekly ? 'Previous week' : 'Previous month'
                    }
                    onPress={() => changePeriod(-1)}
                    style={styles.monthButton}
                  >
                    <ChevronLeft color={colors.text} size={22} />
                  </Pressable>
                  <Text
                    accessibilityRole="header"
                    accessibilityLiveRegion="polite"
                    style={styles.monthTitle}
                  >
                    {weekly
                      ? `${shortDate(weekStart)} – ${shortDate(
                          offsetDays(weekStart, 6),
                        )}`
                      : firstDay.toLocaleDateString(undefined, {
                          month: 'long',
                          year: 'numeric',
                        })}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={weekly ? 'Next week' : 'Next month'}
                    onPress={() => changePeriod(1)}
                    style={styles.monthButton}
                  >
                    <ChevronRight color={colors.text} size={22} />
                  </Pressable>
                </View>

                <View style={styles.week}>
                  {weekdays.map(weekday => (
                    <Text
                      key={weekday}
                      accessible={false}
                      importantForAccessibility="no"
                      style={styles.weekday}
                    >
                      {weekday}
                    </Text>
                  ))}
                </View>

                {weeks.map((week, index) => (
                  <View key={index} style={styles.week}>
                    {week.map((date, weekday) => {
                      if (!date) {
                        return <View key={weekday} style={styles.day} />;
                      }

                      const key = date.getTime();
                      const selected = key === selectedDayKey;
                      const isToday = key === todayKey;
                      const count = tasksByDay.get(key)?.length ?? 0;
                      const label = isToday
                        ? `Today, ${fullDate(date)}`
                        : fullDate(date);
                      return (
                        <Pressable
                          key={weekday}
                          accessibilityRole="button"
                          accessibilityLabel={label}
                          accessibilityState={{ selected }}
                          accessibilityValue={
                            tasks ? { text: formatTaskCount(count) } : undefined
                          }
                          onPress={() => setSelectedDate(date)}
                          style={[
                            styles.day,
                            isToday && styles.today,
                            selected && styles.selectedDay,
                          ]}
                        >
                          <Text
                            style={[
                              styles.dayNumber,
                              selected && styles.selectedDayNumber,
                            ]}
                          >
                            {date.getDate()}
                          </Text>
                          <View
                            style={[
                              styles.dayMarker,
                              count > 0 && styles.dueMarker,
                              count > 0 && selected && styles.selectedDueMarker,
                            ]}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>
            )}

            <View style={styles.agendaHeader}>
              <Text
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
                style={styles.agendaTitle}
              >
                {calendarView
                  ? weekly
                    ? 'Week agenda'
                    : fullDate(selectedDate)
                  : view}
              </Text>
              {calendarView && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Add task for ${fullDate(selectedDate)}`}
                  disabled={!tasks}
                  onPress={() => setNewTaskDate(selectedDate)}
                  style={[styles.todayButton, !tasks && styles.disabledControl]}
                >
                  <Text style={styles.todayButtonText}>
                    {weekly
                      ? `Add task · ${shortDate(selectedDate)}`
                      : 'Add task'}
                  </Text>
                </Pressable>
              )}
            </View>
            {calendarView && (
              <View style={styles.controls}>
                {TASK_FILTERS.map(option => (
                  <Pressable
                    key={option}
                    accessibilityRole="button"
                    accessibilityLabel={`Show ${option.toLowerCase()} tasks`}
                    accessibilityState={{ selected: filter === option }}
                    onPress={() => setFilter(option)}
                    style={[
                      styles.control,
                      filter === option && styles.selectedControl,
                    ]}
                  >
                    <Text style={styles.todayButtonText}>{option}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {calendarView && selectedTasks.length > 0 && (
              <View style={styles.agendaCount}>
                <Text style={styles.secondaryText}>
                  {formatTaskCount(selectedTasks.length)}
                </Text>
              </View>
            )}

            {loadError && (
              <View style={styles.feedback}>
                <Text accessibilityRole="alert" style={styles.errorText}>
                  {tasks
                    ? 'Could not refresh the calendar.'
                    : 'Could not load the calendar.'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading calendar"
                  onPress={refreshTasks}
                  style={styles.todayButton}
                >
                  <Text style={styles.todayButtonText}>Retry</Text>
                </Pressable>
              </View>
            )}
          </>
        }
        ListEmptyComponent={
          tasks ? (
            <View style={styles.emptyState}>
              <Text style={styles.secondaryText}>{emptyMessage}</Text>
            </View>
          ) : !loadError ? (
            <View style={styles.emptyState} accessibilityLiveRegion="polite">
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.secondaryText}>Loading calendar…</Text>
            </View>
          ) : undefined
        }
        renderItem={({ item: { task, due, upcoming } }) => {
          const dueTime = due?.toLocaleTimeString(undefined, {
            hour: 'numeric',
            minute: '2-digit',
          });
          const dueLabel =
            due && (weekly || overdue)
              ? `${shortDate(due)}, ${dueTime}`
              : dueTime ?? 'No due date';
          const priority =
            task.priority.charAt(0).toUpperCase() + task.priority.slice(1);
          return (
            <Pressable
              accessibilityRole={upcoming ? 'text' : 'button'}
              accessibilityLabel={
                upcoming
                  ? `Upcoming repeat of ${task.title}`
                  : `Open task ${task.title}`
              }
              disabled={upcoming}
              accessibilityValue={{
                text: `${dueLabel}, ${priority} priority, ${
                  task.isCompleted ? 'Completed' : 'Active'
                }`,
              }}
              onPress={() => setDetailsTaskId(task.id)}
              style={styles.taskRow}
            >
              <View style={styles.taskIcon}>
                {task.isCompleted ? (
                  <Check color={colors.success} size={20} />
                ) : (
                  <Clock3 color={colors.secondaryText} size={20} />
                )}
              </View>
              <View style={styles.taskBody}>
                <Text style={styles.taskTitle}>{task.title}</Text>
                <View style={styles.taskMetadata}>
                  <Text style={styles.secondaryText}>{dueLabel}</Text>
                  {(upcoming || task.recurrence) && (
                    <Text style={styles.secondaryText}>
                      {upcoming
                        ? 'Upcoming repeat'
                        : task.recurrence?.frequency}
                    </Text>
                  )}
                  <View style={styles.priority}>
                    <View
                      style={[
                        styles.priorityDot,
                        {
                          backgroundColor: TASK_PRIORITY_COLORS[task.priority],
                        },
                      ]}
                    />
                    <Text style={styles.secondaryText}>{priority}</Text>
                  </View>
                </View>
              </View>
              {!upcoming && (
                <ChevronRight color={colors.secondaryText} size={19} />
              )}
            </Pressable>
          );
        }}
      />
      {newTaskDate && (
        <Modal
          animationType="slide"
          onRequestClose={closeTaskForm}
          presentationStyle="fullScreen"
          visible
        >
          <CreateTask
            defaultDueDate={newTaskDate}
            onCancel={closeTaskForm}
            onSave={addTask}
          />
        </Modal>
      )}
      {detailsTask && (
        <TaskDetailsModal
          key={detailsTask.id}
          task={detailsTask}
          backLabel="Back to calendar"
          isSyncing={syncingTaskId === detailsTask.id}
          onClose={() => setDetailsTaskId(null)}
          onTaskChanged={reloadTasks}
        />
      )}
    </SafeAreaView>
  );
};

export default Calendar;
