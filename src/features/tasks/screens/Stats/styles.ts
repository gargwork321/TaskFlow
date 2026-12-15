import { StyleSheet } from 'react-native';
import type { useAppTheme } from '../../../../shared/theme/useAppTheme';

export const createStatsStyles = (
  colors: ReturnType<typeof useAppTheme>['colors'],
) =>
  StyleSheet.create({
    container: {
      backgroundColor: colors.background,
      flex: 1,
    },
    content: {
      gap: 12,
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 24,
    },
    title: {
      color: colors.text,
      fontSize: 24,
      fontWeight: '700',
      marginBottom: 4,
    },
    cardRow: {
      flexDirection: 'row',
      gap: 12,
    },
    stackedRow: {
      flexDirection: 'column',
    },
    card: {
      flex: 1,
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 16,
      borderWidth: 1,
      gap: 6,
      padding: 16,
    },
    cardHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    icon: {
      alignItems: 'center',
      borderRadius: 10,
      height: 36,
      justifyContent: 'center',
      marginBottom: 2,
      width: 36,
    },
    secondaryText: {
      color: colors.secondaryText,
      fontSize: 14,
    },
    statValue: {
      color: colors.text,
      fontSize: 26,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
    },
    panel: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 16,
      borderWidth: 1,
      gap: 10,
      padding: 16,
    },
    panelTitle: {
      color: colors.text,
      fontSize: 17,
      fontWeight: '700',
    },
    completionValue: {
      color: colors.text,
      fontSize: 30,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
    },
    progressTrack: {
      backgroundColor: colors.border,
      borderRadius: 5,
      height: 10,
      overflow: 'hidden',
      width: '100%',
    },
    progressFill: {
      backgroundColor: colors.primary,
      height: '100%',
    },
    rangeButtons: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    rangeButton: {
      alignItems: 'center',
      borderColor: colors.border,
      borderRadius: 10,
      borderWidth: 1,
      flexGrow: 1,
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    rangeSelected: {
      borderColor: colors.primary,
      backgroundColor: `${colors.primary}12`,
    },
    rangeText: {
      color: colors.primary,
      fontSize: 14,
      fontWeight: '600',
    },
    chartDay: {
      alignItems: 'center',
      gap: 4,
      paddingVertical: 6,
      width: 48,
    },
    chartTrack: {
      alignItems: 'center',
      height: 72,
      justifyContent: 'flex-end',
    },
    chartBar: {
      backgroundColor: colors.primary,
      borderRadius: 4,
      width: 20,
    },
    chartZero: {
      backgroundColor: colors.border,
    },
    chartLabel: {
      color: colors.secondaryText,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    breakdownRow: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      minHeight: 50,
      paddingVertical: 8,
    },
    rowContent: {
      flex: 1,
      gap: 4,
    },
    rowLabel: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '600',
    },
    drillDownHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
    },
    drillDownTitle: {
      color: colors.text,
      flex: 1,
      fontSize: 23,
      fontWeight: '700',
    },
    backButton: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 44,
      width: 44,
    },
    taskItem: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 12,
      marginBottom: 8,
      minHeight: 56,
      padding: 12,
    },
    hidden: {
      display: 'none',
    },
    loading: {
      alignItems: 'center',
      gap: 10,
      padding: 20,
    },
    error: {
      color: colors.danger,
      fontSize: 14,
    },
    retryButton: {
      alignSelf: 'flex-start',
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: 8,
    },
    retryText: {
      color: colors.primary,
      fontWeight: '600',
    },
  });
