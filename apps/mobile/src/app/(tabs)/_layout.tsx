import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Pressable, View, type ColorValue } from 'react-native';
import { pendingCount, useAccount } from '@/sync';
import { colors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;

const icon =
  (name: IconName) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={typeof color === 'string' ? color : undefined} size={size} />;

/** Gear in the header: account and sync. A dot shows when something needs attention. */
function AccountButton() {
  const alert = useAccount((s) => s.status === 'error' || !!s.conflictNotice);
  const pending = useAccount((s) => pendingCount(s) > 0);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="חשבון וסנכרון" hitSlop={10} onPress={() => router.push('/account')} style={{ paddingHorizontal: 14 }}>
      <Ionicons name="settings-outline" size={22} color={colors.text} />
      {alert || pending ? (
        <View style={{ position: 'absolute', top: -2, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: alert ? colors.danger : colors.warn }} />
      ) : null}
    </Pressable>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerTitleAlign: 'center',
        headerRight: () => <AccountButton />,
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
