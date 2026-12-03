import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { colors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;

const icon =
  (name: IconName) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={typeof color === 'string' ? color : undefined} size={size} />;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerTitleAlign: 'center',
        tabBarActiveTintColor: colors.primary,
        tabBarLabelStyle: { fontSize: 11 },
        sceneStyle: { backgroundColor: colors.bg, direction: 'rtl' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'שבצ"ק', tabBarIcon: icon('calendar-outline') }} />
      <Tabs.Screen name="home" options={{ title: 'מי בבית', tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen name="tasks" options={{ title: 'משימות', tabBarIcon: icon('list-outline') }} />
      <Tabs.Screen name="soldiers" options={{ title: 'חיילים', tabBarIcon: icon('people-outline') }} />
      <Tabs.Screen name="constraints" options={{ title: 'אילוצים', tabBarIcon: icon('options-outline') }} />
      <Tabs.Screen name="assistant" options={{ title: 'עוזר', headerTitle: 'עוזר AI', tabBarIcon: icon('chatbubbles-outline') }} />
    </Tabs>
  );
}
