import { Alert } from 'react-native';
import { deleteTask } from '../data/tasksRepository';
import type { Task } from '../domain/Task';

export const reportDatabaseError = (action: string, error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Unknown database error.';
  Alert.alert(`Could not ${action}`, message);
};

export const confirmDeleteTask = (task: Task, onDeleted: () => void) => {
  Alert.alert(
    'Delete task',
    `Are you sure you want to delete "${task.title}"?`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteTask(task.id)
            .then(onDeleted)
            .catch(error => reportDatabaseError('delete task', error));
        },
      },
    ],
  );
};
