import { StyleSheet } from 'react-native';
import type { useAppTheme } from '../../../../shared/theme/useAppTheme';

export const createSettingsStyles = (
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
    panel: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 16,
    },
    sectionTitle: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 16,
    },
    heading: {
      color: colors.text,
      flex: 1,
      fontSize: 17,
      fontWeight: '700',
    },
    infoRow: {
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 4,
      paddingVertical: 12,
    },
    label: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '600',
    },
    secondaryText: {
      color: colors.secondaryText,
      fontSize: 14,
    },
    modeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingBottom: 16,
    },
    mode: {
      alignItems: 'center',
      borderColor: colors.border,
      borderRadius: 10,
      borderWidth: 1,
      flexGrow: 1,
      justifyContent: 'center',
      minHeight: 44,
      paddingHorizontal: 12,
    },
    selectedMode: {
      backgroundColor: `${colors.primary}16`,
      borderColor: colors.primary,
    },
    dropdown: {
      minHeight: 44,
    },
    dropdownMenu: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    switchRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
    },
    switchLabel: {
      flex: 1,
      gap: 4,
    },
    preferenceError: {
      color: colors.danger,
      paddingVertical: 12,
    },
    action: {
      alignItems: 'center',
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      minHeight: 48,
      paddingVertical: 8,
    },
    actionText: {
      color: colors.primary,
      flex: 1,
      fontSize: 15,
      fontWeight: '600',
    },
    destructiveActionText: {
      color: colors.danger,
    },
    disabled: {
      opacity: 0.5,
    },
  });
