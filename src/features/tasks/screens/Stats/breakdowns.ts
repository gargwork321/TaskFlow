import { TASK_LISTS, TASK_PRIORITIES } from '../../constants/taskConstants';
import type { Task } from '../../domain/Task';

export type StatsGroup = {
  key: string;
  label: string;
  tasks: Task[];
  summary?: string;
};

const taskGroup = (key: string, label: string): StatsGroup => ({
  key,
  label,
  tasks: [],
});

export const getStatsBreakdowns = (tasks: Task[], now: number) => {
  const total = { ...taskGroup('total', 'Total'), tasks };
  const active = taskGroup('active', 'Active');
  const completed = taskGroup('completed', 'Completed');
  const overdue = taskGroup('overdue', 'Overdue');
  const dueToday = taskGroup('today', 'Due today');
  const nextWeek = taskGroup('next-week', 'Next 7 days');
  const noDate = taskGroup('no-date', 'No date');
  const noList = taskGroup('no-list', 'No list');
  const priorities = [...TASK_PRIORITIES].reverse().map(priority => ({
    priority,
    ...taskGroup(priority, `${priority[0].toUpperCase()}${priority.slice(1)}`),
    overdueCount: 0,
  }));
  const lists = new Map<string, StatsGroup>(
    TASK_LISTS.map(list => [list, taskGroup(`list:${list}`, list)]),
  );
  const weekEnd = new Date(now);
  weekEnd.setHours(0, 0, 0, 0);
  const tomorrow = new Date(weekEnd);
  tomorrow.setDate(tomorrow.getDate() + 1);
  weekEnd.setDate(weekEnd.getDate() + 8);

  for (const task of tasks) {
    const list = task.list?.trim();
    if (list) {
      if (!lists.has(list)) {
        lists.set(list, taskGroup(`list:${list}`, list));
      }
      lists.get(list)?.tasks.push(task);
    } else {
      noList.tasks.push(task);
    }

    if (task.isCompleted) {
      completed.tasks.push(task);
      continue;
    }

    active.tasks.push(task);
    const due = Date.parse(task.dueDate ?? '');
    const isOverdue = due < now;
    const priority = priorities.find(group => group.priority === task.priority);
    if (priority) {
      priority.tasks.push(task);
      priority.overdueCount += Number(isOverdue);
    }

    if (Number.isNaN(due)) {
      noDate.tasks.push(task);
    } else if (isOverdue) {
      overdue.tasks.push(task);
    } else if (due < tomorrow.getTime()) {
      dueToday.tasks.push(task);
    } else if (due < weekEnd.getTime()) {
      nextWeek.tasks.push(task);
    }
  }

  return {
    total,
    active,
    completed,
    overdue,
    priorities: priorities.map(group => ({
      ...group,
      summary: `${group.tasks.length.toLocaleString()} active · ${group.overdueCount.toLocaleString()} overdue`,
    })),
    lists: [...lists.values(), noList].map(group => {
      const done = group.tasks.filter(task => task.isCompleted).length;
      return {
        ...group,
        summary: `${(
          group.tasks.length - done
        ).toLocaleString()} active · ${done.toLocaleString()} completed`,
      };
    }),
    deadlines: [overdue, dueToday, nextWeek, noDate],
  };
};

export const completionRanges = [7, 30] as const;
export type CompletionRange = (typeof completionRanges)[number];
export type CompletionDay = StatsGroup & { date: Date };

export const getCompletionTrend = (
  completedTasks: Task[],
  now: number,
  range: CompletionRange,
) => {
  const today = new Date(now);
  const days = Array.from({ length: range }, (_, index): CompletionDay => {
    const date = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - range + 1 + index,
    );
    return {
      ...taskGroup(
        `completed-on:${date.getTime()}`,
        date.toLocaleDateString(undefined, { dateStyle: 'full' }),
      ),
      date,
    };
  });
  const byDay = new Map(days.map(day => [day.date.getTime(), day]));
  let total = 0;
  let max = 0;

  for (const task of completedTasks) {
    const date = new Date(task.completedAt ?? '');
    if (date.getTime() > now) {
      continue;
    }
    const day = byDay.get(date.setHours(0, 0, 0, 0));
    if (day) {
      day.tasks.push(task);
      total += 1;
      max = Math.max(max, day.tasks.length);
    }
  }
  return { days, total, max };
};
