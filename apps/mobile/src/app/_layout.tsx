import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, I18nManager, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useEffect } from 'react';
import { useApp } from '@/data/store';
import { bootSync, useAccount } from '@/sync';
import { colors } from '@/ui/theme';

// Hebrew UI: right-to-left everywhere. On Android/iOS the native flag also mirrors system UI.
if (Platform.OS !== 'web' && !I18nManager.isRTL) {
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(true);
}

export default function RootLayout() {
  const hydrated = useApp((s) => s.hydrated) && useAccount((s) => s.hydrated);
  useEffect(() => {
    if (hydrated) void bootSync();
  }, [hydrated]);
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, direction: 'rtl', backgroundColor: colors.bg }}>
        <StatusBar style="dark" />
        {!hydrated ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <Stack
            screenOptions={{
              headerTitleAlign: 'center',
              headerStyle: { backgroundColor: colors.card },
              contentStyle: { backgroundColor: colors.bg, direction: 'rtl' },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="cell" options={{ presentation: 'modal', title: 'עריכת משמרת' }} />
            <Stack.Screen name="soldier/[id]" options={{ presentation: 'modal', title: 'חייל' }} />
            <Stack.Screen name="task/[id]" options={{ presentation: 'modal', title: 'משימה' }} />
            <Stack.Screen name="leave" options={{ presentation: 'modal', title: 'יציאה הביתה' }} />
            <Stack.Screen name="import" options={{ presentation: 'modal', title: 'ייבוא מהאקסל' }} />
            <Stack.Screen name="export" options={{ presentation: 'modal', title: 'ייצוא PDF' }} />
            <Stack.Screen name="constraint/[id]" options={{ presentation: 'modal', title: 'אילוץ' }} />
            <Stack.Screen name="account" options={{ presentation: 'modal', title: 'חשבון וסנכרון' }} />
          </Stack>
        )}
      </View>
    </SafeAreaProvider>
  );
}
