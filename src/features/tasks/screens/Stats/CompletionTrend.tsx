import { useRef, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useAppTheme } from '../../../../shared/theme/useAppTheme';
import {
  completionRanges,
  type CompletionRange,
  type StatsGroup,
  type getCompletionTrend,
} from './breakdowns';
import { createStatsStyles } from './styles';

type CompletionTrendProps = {
  range: CompletionRange;
  trend: ReturnType<typeof getCompletionTrend>;
  onRangeChange: (range: CompletionRange) => void;
  onOpenDay: (day: StatsGroup) => void;
};

const CompletionTrend = ({
  range,
  trend,
  onRangeChange,
  onOpenDay,
}: CompletionTrendProps) => {
  const { colors } = useAppTheme();
  const styles = createStatsStyles(colors);
  const chart = useRef<ComponentRef<typeof ScrollView>>(null);
  const taskCount = `${trend.total.toLocaleString()} ${
    trend.total === 1 ? 'task' : 'tasks'
  } completed`;

  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.panelTitle}>
        Completion trends
      </Text>
      <View style={styles.rangeButtons}>
        {completionRanges.map(option => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: range === option }}
            onPress={() => onRangeChange(option)}
            style={[
              styles.rangeButton,
              range === option && styles.rangeSelected,
            ]}
          >
            <Text style={styles.rangeText}>{`Last ${option} days`}</Text>
          </Pressable>
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.rowLabel}>
        {taskCount}
      </Text>
      <ScrollView
        key={range}
        ref={chart}
        horizontal
        accessibilityLabel="Daily completions"
        onContentSizeChange={() =>
          chart.current?.scrollToEnd({ animated: false })
        }
      >
        {trend.days.map(day => {
          const count = day.tasks.length;
          const height = trend.max ? Math.round((count / trend.max) * 72) : 0;
          return (
            <Pressable
              key={day.key}
              accessibilityRole="button"
              accessibilityLabel={`${day.label}, ${count} ${
                count === 1 ? 'completion' : 'completions'
              }`}
              onPress={() => onOpenDay(day)}
              style={styles.chartDay}
            >
              <Text style={styles.chartLabel}>{count.toLocaleString()}</Text>
              <View style={styles.chartTrack}>
                <View
                  style={[
                    styles.chartBar,
                    { height: Math.max(2, height) },
                    !count && styles.chartZero,
                  ]}
                />
              </View>
              <Text numberOfLines={1} style={styles.chartLabel}>
                {day.date.toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                })}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
};

export default CompletionTrend;
