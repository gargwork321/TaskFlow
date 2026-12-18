/**
 * Sample React Native App
 * https://github.com/facebook/react-native
 *
 * @format
 */

import { useEffect, useMemo, useState } from 'react';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import { ActivityIndicator, StatusBar, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TaskDataProvider } from './src/features/tasks/data/TaskDataProvider';
import { AppPreferencesProvider } from './src/features/tasks/data/AppPreferencesProvider';
import {
  completeOnboarding,
  isOnboardingPending,
} from './src/features/tasks/data/tasksRepository';
import { useAppTheme } from './src/shared/theme/useAppTheme';
import BottomTabNavigator from './src/app/navigation/BottomTabNavigator';
import Onboarding from './src/app/onboarding/Onboarding';

const styles = StyleSheet.create({ loading: { flex: 1 } });

function AppContent() {
  const { colors, dark } = useAppTheme();
  const [showOnboarding, setShowOnboarding] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const pending = await isOnboardingPending().catch(() => false);
      if (mounted) {
        setShowOnboarding(pending);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, []);

  const finishOnboarding = async () => {
    await completeOnboarding();
    setShowOnboarding(false);
  };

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
      {showOnboarding === null ? (
        <ActivityIndicator
          accessibilityLabel="Loading TaskFlow"
          color={colors.primary}
          style={[styles.loading, { backgroundColor: colors.background }]}
        />
      ) : showOnboarding ? (
        <Onboarding onFinish={finishOnboarding} />
      ) : (
        <NavigationContainer theme={navigationTheme}>
          <TaskDataProvider>
            <BottomTabNavigator />
          </TaskDataProvider>
        </NavigationContainer>
      )}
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
