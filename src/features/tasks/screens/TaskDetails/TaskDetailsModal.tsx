import { useState } from 'react';
import { Modal } from 'react-native';
import {
  createTask,
  generateTaskId,
  saveTask,
  updateTaskFields,
} from '../../data/tasksRepository';
import { useAppPreferences } from '../../data/AppPreferencesProvider';
import type { Task } from '../../domain/Task';
import { askForTaskReminderPermission } from '../../reminders/taskReminders';
import CreateTask from '../CreateTask';
import { confirmDeleteTask, reportDatabaseError } from '../taskActions';
import TaskDetails from './index';

type TaskDetailsProps = {
  task: Task;
  backLabel: string;
  isSyncing?: boolean;
  onClose: () => void;
  onTaskChanged: () => Promise<void>;
};

export const TaskDetailsContent = ({
  task,
  backLabel,
  isSyncing = false,
  onClose,
  onTaskChanged,
}: TaskDetailsProps) => {
  const {
    preferences: { remindersEnabled },
  } = useAppPreferences();
  const [editing, setEditing] = useState<'task' | 'date' | null>(null);

  const updateDetails = async (updates: Partial<Task>) => {
    try {
      await updateTaskFields(task.id, updates);
      await onTaskChanged();
    } catch (error) {
      reportDatabaseError('update task', error);
    }
  };

  const saveEdits = async (editedTask: Task) => {
    try {
      await saveTask(editedTask);
      await onTaskChanged();
      setEditing(null);
    } catch (error) {
      reportDatabaseError('save task', error);
    }
  };

  const duplicate = async () => {
    const now = new Date().toISOString();
    try {
      const id = await generateTaskId();
      await createTask({
        ...task,
        id,
        recurrence: task.recurrence && {
          ...task.recurrence,
          seriesId: id,
          occurrence: 0,
        },
        title: `${task.title} (copy)`,
        isCompleted: false,
        createdAt: now,
        updatedAt: now,
        syncStatus: 'pending',
      });
      await onTaskChanged();
      onClose();
    } catch (error) {
      reportDatabaseError('duplicate task', error);
    }
  };

  const schedule = (offset: number) => {
    const date = new Date();
    const current = new Date(task.dueDate ?? '');
    const hasTime = !Number.isNaN(current.getTime());
    date.setDate(date.getDate() + offset);
    date.setHours(
      hasTime ? current.getHours() : 12,
      hasTime ? current.getMinutes() : 0,
      0,
      0,
    );
    const recurrence = task.recurrence && {
      ...task.recurrence,
      anchorDay: date.getDate(),
    };
    updateDetails({ dueDate: date.toISOString(), recurrence });
  };

  return editing ? (
    <CreateTask
      initialTask={task}
      pickingDueDate={editing === 'date'}
      onCancel={onClose}
      onSave={saveEdits}
    />
  ) : (
    <TaskDetails
      task={task}
      backLabel={backLabel}
      isSyncing={isSyncing}
      onBack={onClose}
      onEdit={() => setEditing('task')}
      onSchedule={schedule}
      onPickDate={() => setEditing('date')}
      onDelete={() =>
        confirmDeleteTask(task, async () => {
          await onTaskChanged();
          onClose();
        })
      }
      onDuplicate={duplicate}
      onToggleComplete={() => updateDetails({ isCompleted: !task.isCompleted })}
      onMoveTo={list => updateDetails({ list })}
      onSetReminder={async reminder => {
        if (remindersEnabled && reminder !== 'None') {
          await askForTaskReminderPermission();
        }
        await updateDetails({ reminder });
      }}
    />
  );
};

const TaskDetailsModal = (props: TaskDetailsProps) => (
  <Modal
    animationType="slide"
    onRequestClose={props.onClose}
    presentationStyle="fullScreen"
    visible
  >
    <TaskDetailsContent {...props} />
  </Modal>
);

export default TaskDetailsModal;
