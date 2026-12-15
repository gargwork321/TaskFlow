import { useColorScheme } from 'react-native';
import { useAppPreferences } from '../../features/tasks/data/AppPreferencesProvider';
import { darkTheme } from './darkTheme';
import { lightTheme } from './lightTheme';

const useAppColorScheme = () => {
  const system = useColorScheme();
  const { preferences } = useAppPreferences();
  return preferences.appearance === 'System'
    ? system
    : preferences.appearance === 'Dark'
    ? 'dark'
    : 'light';
};

export const useAppTheme = () => {
  const dark = useAppColorScheme() === 'dark';
  return { dark, colors: dark ? darkTheme.colors : lightTheme.colors };
};
