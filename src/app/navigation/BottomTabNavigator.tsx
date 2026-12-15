import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Tasks from '../../features/tasks/screens/Tasks';
import Setting from '../../features/tasks/screens/Setting';
import Calendar from '../../features/tasks/screens/Calendar';
import Stats from '../../features/tasks/screens/Stats';
import {
  ListChecks,
  CalendarDays,
  ChartNoAxesColumn,
  Settings,
  type LucideIcon,
} from 'lucide-react-native';
import { useAppTheme } from '../../shared/theme/useAppTheme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_COLORS } from '../../shared/constants/appConstants';
import type { MainTabRoutes } from './tabRoutes';

const Tab = createBottomTabNavigator<MainTabRoutes>();

const tabIcon =
  (Icon: LucideIcon) =>
  ({ color, size }: { color: string; size: number }) =>
    <Icon color={color} size={size} />;

const tasksIcon = tabIcon(ListChecks);
const calendarIcon = tabIcon(CalendarDays);
const statsIcon = tabIcon(ChartNoAxesColumn);
const settingsIcon = tabIcon(Settings);

function TabNavigation() {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: APP_COLORS.accent,
        tabBarInactiveTintColor: theme.colors.secondaryText,
        tabBarStyle: {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          height: 64 + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 7,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}
    >
      <Tab.Screen
        name="Tasks"
        component={Tasks}
        options={{
          headerShown: false,
          tabBarIcon: tasksIcon,
        }}
      />
      <Tab.Screen
        name="Calendar"
        component={Calendar}
        options={{
          headerShown: false,
          tabBarIcon: calendarIcon,
        }}
      />
      <Tab.Screen
        name="Stats"
        component={Stats}
        options={{
          headerShown: false,
          tabBarIcon: statsIcon,
        }}
      />
      <Tab.Screen
        name="Settings"
        component={Setting}
        options={{
          tabBarIcon: settingsIcon,
        }}
      />
    </Tab.Navigator>
  );
}

export default TabNavigation;
