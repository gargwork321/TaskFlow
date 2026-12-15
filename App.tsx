/**
 * Sample React Native App
 * https://github.com/facebook/react-native
 *
 * @format
 */

import { NavigationContainer } from '@react-navigation/native';
import { StatusBar, useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TaskDataProvider } from './src/features/tasks/data/TaskDataProvider';
import BottomTabNavigator from './src/app/navigation/BottomTabNavigator';

function App() {
  const colorScheme = useColorScheme();

  return (
    <SafeAreaProvider>
      <StatusBar
        barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
      />
      <NavigationContainer>
        <TaskDataProvider>
          <BottomTabNavigator />
        </TaskDataProvider>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

export default App;
