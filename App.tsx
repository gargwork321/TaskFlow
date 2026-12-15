/**
 * Sample React Native App
 * https://github.com/facebook/react-native
 *
 * @format
 */

import { useMemo } from 'react';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TaskDataProvider } from './src/features/tasks/data/TaskDataProvider';
import { AppPreferencesProvider } from './src/features/tasks/data/AppPreferencesProvider';
import { useAppTheme } from './src/shared/theme/useAppTheme';
import BottomTabNavigator from './src/app/navigation/BottomTabNavigator';

function AppContent() {
  const { colors, dark } = useAppTheme();
  const navigationTheme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.primary,
        background: colors.background,
        card: colors.surface,
        text: colors.text,
        border: colors.border,
      },
    };
  }, [colors, dark]);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <NavigationContainer theme={navigationTheme}>
        <TaskDataProvider>
          <BottomTabNavigator />
        </TaskDataProvider>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

function App() {
  return (
    <AppPreferencesProvider>
      <AppContent />
    </AppPreferencesProvider>
  );
}

export default App;
