export const TASK_REPEAT_FREQUENCIES = ['Daily', 'Weekly', 'Monthly'] as const;

export type TaskRecurrence = {
  frequency: (typeof TASK_REPEAT_FREQUENCIES)[number];
  seriesId: string;
  occurrence: number;
  anchorDay: number;
};

export const isTaskRecurrence = (value: unknown): value is TaskRecurrence => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const { frequency, seriesId, occurrence, anchorDay } =
    value as Partial<TaskRecurrence>;
  return (
    TASK_REPEAT_FREQUENCIES.some(option => option === frequency) &&
    typeof seriesId === 'string' &&
    seriesId.length > 0 &&
    typeof occurrence === 'number' &&
    Number.isSafeInteger(occurrence) &&
    occurrence >= 0 &&
    typeof anchorDay === 'number' &&
    Number.isInteger(anchorDay) &&
    anchorDay >= 1 &&
    anchorDay <= 31
  );
};

export const recurrenceDate = (
  due: Date,
  recurrence: TaskRecurrence,
  offset: number,
) => {
  const result = new Date(due);
  if (recurrence.frequency === 'Monthly') {
    const month = due.getMonth() + offset;
    const monthEnd = new Date(due.getFullYear(), month + 1, 0).getDate();
    result.setMonth(month, Math.min(recurrence.anchorDay, monthEnd));
  } else {
    const days = recurrence.frequency === 'Weekly' ? 7 : 1;
    result.setDate(due.getDate() + days * offset);
  }
  return result;
};

// Start near the requested range even if the active occurrence is years overdue.
export const upcomingRecurrenceDates = (
  due: Date,
  recurrence: TaskRecurrence,
  start: Date,
  end: Date,
) => {
  const daysApart = (start.getTime() - due.getTime()) / 86_400_000;
  const monthsApart =
    (start.getFullYear() - due.getFullYear()) * 12 +
    start.getMonth() -
    due.getMonth();
  const estimatedOffset =
    recurrence.frequency === 'Monthly'
      ? monthsApart
      : Math.floor(daysApart / (recurrence.frequency === 'Weekly' ? 7 : 1));
  const dates: Date[] = [];
  for (let offset = Math.max(1, estimatedOffset - 1); ; offset += 1) {
    const date = recurrenceDate(due, recurrence, offset);
    if (date >= end || Number.isNaN(date.getTime())) {
      return dates;
    }
    if (date >= start) {
      dates.push(date);
    }
  }
};
