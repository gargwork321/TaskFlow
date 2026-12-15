import { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import { useTaskData } from '../../data/TaskDataProvider';
import { TaskDetailsContent } from '../TaskDetails/TaskDetailsModal';
import type { StatsGroup } from './breakdowns';
import { createStatsStyles } from './styles';

type StatsTaskListProps = {
  group: StatsGroup;
  onClose: () => void;
};

const StatsTaskList = ({ group, onClose }: StatsTaskListProps) => {
  const { colors } = useAppTheme();
  const styles = createStatsStyles(colors);
  const { taskList, syncingTaskId, reloadTasks } = useTaskData();
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const detailsTask = taskList?.tasks.find(task => task.id === detailsId);
  const closeDetails = () => setDetailsId(null);

  useEffect(() => {
    if (detailsId && taskList && !detailsTask) {
      setDetailsId(null);
    }
  }, [detailsId, taskList, detailsTask]);

  return (
    <Modal
      animationType="slide"
      onRequestClose={detailsTask ? closeDetails : onClose}
      presentationStyle="fullScreen"
      visible
    >
      <SafeAreaView
        edges={['top', 'bottom', 'left', 'right']}
        style={[styles.container, detailsTask && styles.hidden]}
      >
        <View style={styles.drillDownHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to stats"
            onPress={onClose}
            style={styles.backButton}
          >
            <ChevronLeft color={colors.text} size={24} />
          </Pressable>
          <Text accessibilityRole="header" style={styles.drillDownTitle}>
            {group.label}
          </Text>
        </View>
        <FlatList
          accessibilityLabel="Tasks in this breakdown"
          contentContainerStyle={styles.content}
          data={group.tasks}
          keyExtractor={task => task.id}
          ListEmptyComponent={
            <Text style={styles.secondaryText}>No matching tasks.</Text>
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open task ${item.title}`}
              onPress={() => setDetailsId(item.id)}
              style={styles.taskItem}
            >
              <View style={styles.rowContent}>
                <Text style={styles.rowLabel}>{item.title}</Text>
                <Text style={styles.secondaryText}>
                  {item.isCompleted ? 'Completed' : 'Active'}
                </Text>
              </View>
              <ChevronRight color={colors.secondaryText} size={18} />
            </Pressable>
          )}
        />
      </SafeAreaView>
      {detailsTask && (
        <TaskDetailsContent
          key={detailsTask.id}
          task={detailsTask}
          backLabel="Back to matching tasks"
          isSyncing={syncingTaskId === detailsTask.id}
          onClose={closeDetails}
          onTaskChanged={reloadTasks}
        />
      )}
    </Modal>
  );
};

export default StatsTaskList;
