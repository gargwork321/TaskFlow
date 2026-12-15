import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock3,
  ListChecks,
} from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import { useTaskData } from '../../data/TaskDataProvider';
import type { Task } from '../../domain/Task';
import {
  getCompletionTrend,
  getStatsBreakdowns,
  type CompletionRange,
  type StatsGroup,
} from './breakdowns';
import CompletionTrend from './CompletionTrend';
import StatsTaskList from './StatsTaskList';
import { createStatsStyles } from './styles';

const emptyTasks: Task[] = [];
const countLabel = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? 'task' : 'tasks'}`;

const Stats = () => {
  const { colors } = useAppTheme();
  const styles = createStatsStyles(colors);
  const { fontScale } = useWindowDimensions();
  const { taskList, loadError, reloadTasks } = useTaskData();
  const [now, setNow] = useState(Date.now);
  const [retrying, setRetrying] = useState(false);
  const [completionRange, setCompletionRange] = useState<CompletionRange>(7);
  const [selection, setSelection] = useState<Pick<
    StatsGroup,
    'key' | 'label'
  > | null>(null);

  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
      const timer = setInterval(() => setNow(Date.now()), 60_000);
      return () => clearInterval(timer);
    }, []),
  );

  const retry = async () => {
    setRetrying(true);
    try {
      await reloadTasks();
    } finally {
      setRetrying(false);
    }
  };

  const tasks = taskList?.tasks ?? emptyTasks;
  const breakdowns = useMemo(
    () => getStatsBreakdowns(tasks, now),
    [tasks, now],
  );
  const trend = useMemo(
    () => getCompletionTrend(breakdowns.completed.tasks, now, completionRange),
    [breakdowns.completed.tasks, now, completionRange],
  );
  const total = breakdowns.total.tasks.length;
  const completed = breakdowns.completed.tasks.length;
  const completionRate = total ? Math.round((completed / total) * 100) : 0;
  const cardRows = [
    [
      { group: breakdowns.total, Icon: ListChecks, color: colors.primary },
      { group: breakdowns.active, Icon: Circle, color: colors.primary },
    ],
    [
      {
        group: breakdowns.completed,
        Icon: CheckCircle2,
        color: colors.success,
      },
      { group: breakdowns.overdue, Icon: Clock3, color: colors.danger },
    ],
  ];
  const sections = [
    { title: 'Priority breakdown', groups: breakdowns.priorities },
    { title: 'List breakdown', groups: breakdowns.lists },
    { title: 'Upcoming deadlines', groups: breakdowns.deadlines },
  ];
  const selectedGroup =
    selection &&
    ([
      breakdowns.total,
      breakdowns.active,
      breakdowns.completed,
      ...breakdowns.priorities,
      ...breakdowns.lists,
      ...breakdowns.deadlines,
      ...trend.days,
    ].find(group => group.key === selection.key) ?? {
      ...selection,
      tasks: emptyTasks,
    });

  const openGroup = ({ key, label }: StatsGroup) =>
    setSelection({ key, label });

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          Stats
        </Text>

        {loadError && !retrying && (
          <View style={styles.panel}>
            <Text accessibilityRole="alert" style={styles.error}>
              {taskList ? 'Could not refresh stats.' : 'Could not load stats.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading stats"
              onPress={retry}
              style={styles.retryButton}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        )}

        {(!taskList && !loadError) || retrying ? (
          <View style={styles.loading} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.secondaryText}>Loading stats…</Text>
          </View>
        ) : null}

        {taskList && (
          <>
            {cardRows.map(row => (
              <View
                key={row[0].group.key}
                style={[styles.cardRow, fontScale >= 1.5 && styles.stackedRow]}
              >
                {row.map(({ group, Icon, color }) => (
                  <Pressable
                    key={group.key}
                    accessibilityRole="button"
                    accessibilityLabel={`${group.label} tasks, ${group.tasks.length}`}
                    onPress={() => openGroup(group)}
                    style={styles.card}
                  >
                    <View style={styles.cardHeader}>
                      <View
                        style={[styles.icon, { backgroundColor: `${color}16` }]}
                      >
                        <Icon size={20} color={color} />
                      </View>
                      <ChevronRight color={colors.secondaryText} size={16} />
                    </View>
                    <Text style={styles.secondaryText}>{group.label}</Text>
                    <Text style={styles.statValue}>
                      {group.tasks.length.toLocaleString()}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ))}
            <View style={styles.panel}>
              <Text accessibilityRole="header" style={styles.panelTitle}>
                Overall completion
              </Text>
              {total ? (
                <>
                  <Text
                    style={styles.completionValue}
                  >{`${completionRate}%`}</Text>
                  <View
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel="Overall task completion"
                    accessibilityValue={{
                      min: 0,
                      max: 100,
                      now: completionRate,
                    }}
                    style={styles.progressTrack}
                  >
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${completionRate}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.secondaryText}>
                    {completed.toLocaleString()} of {total.toLocaleString()}{' '}
                    tasks completed
                  </Text>
                </>
              ) : (
                <Text style={styles.secondaryText}>No tasks yet.</Text>
              )}
            </View>

            <CompletionTrend
              range={completionRange}
              trend={trend}
              onRangeChange={setCompletionRange}
              onOpenDay={openGroup}
            />

            {total > 0 &&
              sections.map(({ title, groups }) => (
                <View key={title} style={styles.panel}>
                  <Text accessibilityRole="header" style={styles.panelTitle}>
                    {title}
                  </Text>
                  {groups.map(group => {
                    const summary =
                      group.summary ?? countLabel(group.tasks.length);
                    return (
                      <Pressable
                        key={group.key}
                        accessibilityRole="button"
                        accessibilityLabel={`${group.label}, ${summary}`}
                        onPress={() => openGroup(group)}
                        style={styles.breakdownRow}
                      >
                        <View style={styles.rowContent}>
                          <Text style={styles.rowLabel}>{group.label}</Text>
                          <Text style={styles.secondaryText}>{summary}</Text>
                        </View>
                        <ChevronRight color={colors.secondaryText} size={18} />
                      </Pressable>
                    );
                  })}
                </View>
              ))}
          </>
        )}
      </ScrollView>
      {selectedGroup && (
        <StatsTaskList
          group={selectedGroup}
          onClose={() => setSelection(null)}
        />
      )}
    </SafeAreaView>
  );
};

export default Stats;
