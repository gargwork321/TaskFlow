import { StyleSheet } from 'react-native';
import type { useAppTheme } from '../../../../shared/theme/useAppTheme';

export const createCalendarStyles = (
  colors: ReturnType<typeof useAppTheme>['colors'],
) =>
  StyleSheet.create({
    container: {
      backgroundColor: colors.background,
      flex: 1,
    },
    content: {
      paddingHorizontal: 18,
      paddingBottom: 24,
      paddingTop: 8,
    },
    header: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
      justifyContent: 'space-between',
      marginBottom: 14,
    },
    title: {
      color: colors.text,
      flexShrink: 1,
      fontSize: 24,
      fontWeight: '700',
    },
    todayButton: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    todayButtonText: {
      color: colors.primary,
      fontSize: 14,
      fontWeight: '600',
    },
    controls: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 10,
    },
    control: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      justifyContent: 'center',
      minHeight: 44,
      padding: 6,
    },
    selectedControl: {
      borderColor: colors.primary,
      borderWidth: 2,
    },
    disabledControl: {
      opacity: 0.5,
    },
    monthCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 18,
      borderWidth: 1,
      padding: 8,
    },
    monthHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      marginBottom: 6,
    },
    monthButton: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 44,
      width: 44,
    },
    monthTitle: {
      color: colors.text,
      flex: 1,
      fontSize: 18,
      fontWeight: '700',
      textAlign: 'center',
    },
    week: {
      flexDirection: 'row',
      gap: 2,
    },
    weekday: {
      color: colors.secondaryText,
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      paddingBottom: 6,
      textAlign: 'center',
    },
    day: {
      alignItems: 'center',
      borderColor: 'transparent',
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      gap: 3,
      justifyContent: 'center',
      minHeight: 46,
      paddingVertical: 4,
    },
    today: {
      borderColor: colors.primary,
    },
    selectedDay: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    dayNumber: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '600',
    },
    selectedDayNumber: {
      color: colors.surface,
    },
    dayMarker: {
      borderRadius: 3,
      height: 5,
      width: 5,
    },
    dueMarker: {
      backgroundColor: colors.primary,
    },
    selectedDueMarker: {
      backgroundColor: colors.surface,
    },
    agendaHeader: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
      justifyContent: 'space-between',
      marginBottom: 12,
      marginTop: 18,
    },
    agendaCount: {
      marginBottom: 8,
    },
    agendaTitle: {
      color: colors.text,
      flex: 1,
      fontSize: 18,
      fontWeight: '700',
    },
    secondaryText: {
      color: colors.secondaryText,
      fontSize: 14,
    },
    emptyState: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 14,
      borderWidth: 1,
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 20,
    },
    feedback: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
      marginBottom: 10,
    },
    errorText: {
      color: colors.danger,
      flex: 1,
    },
    taskRow: {
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 10,
      marginBottom: 8,
      minHeight: 64,
      padding: 12,
    },
    taskIcon: {
      alignItems: 'center',
      backgroundColor: colors.background,
      borderRadius: 10,
      height: 36,
      justifyContent: 'center',
      width: 36,
    },
    taskBody: {
      flex: 1,
      gap: 4,
    },
    taskTitle: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '600',
    },
    taskMetadata: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    priority: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 4,
    },
    priorityDot: {
      borderRadius: 3,
      height: 6,
      width: 6,
    },
  });
