import Ionicons from '@expo/vector-icons/Ionicons';
import type { Task } from '@shavzak/scheduler';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { duplicateTask, moveTask, sortedTasks, upsertTask } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { Badge, Button, Card, Empty, Field, Muted, Row, Text } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

function summary(t: Task): string {
  const h = t.shiftDurationMin / 60;
  const parts = [`${Number.isInteger(h) ? h : h.toFixed(1)} ש׳ מ-${t.firstShiftStart}`, `${t.requiredSoldiers} חיילים`];
  if (t.requiredCommanders) parts.push(`${t.requiredCommanders} מפקדים`);
  if (t.requiredDrivers) parts.push(`${t.requiredDrivers} נהגים`);
  if (t.activeWindow) parts.push(`פעילה ${t.activeWindow.from}-${t.activeWindow.to}`);
  return parts.join(' · ');
}

export default function TasksScreen() {
  const data = useData();
  const update = useUpdate();
  const tasks = sortedTasks(data.tasks);

  if (!tasks.length) {
    return (
      <Empty title="אין עדיין משימות" hint="אפשר לייבא מהאקסל או להגדיר משימה חדשה.">
        <Button title="משימה חדשה" onPress={() => router.push('/task/new')} />
        <Button title="ייבוא מהאקסל" kind="secondary" onPress={() => router.push('/import')} />
      </Empty>
    );
  }

  return (
    <FlatList
      data={tasks}
      keyExtractor={(t) => t.id}
      contentContainerStyle={{ padding: space.md, gap: space.sm }}
      ListHeaderComponent={<Button title="משימה חדשה" onPress={() => router.push('/task/new')} style={{ marginBottom: space.sm }} />}
      ListFooterComponent={
        <View style={{ gap: space.sm, marginTop: space.sm }}>
          <Muted>הסדר כאן הוא סדר ההופעה בשבצ״ק המודפס.</Muted>
          <DailyLimit />
        </View>
      }
      renderItem={({ item, index }) => (
        <View style={{ backgroundColor: colors.card, borderRadius: 10, borderWidth: 1, borderColor: colors.border, opacity: item.disabled ? 0.55 : 1 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/task/[id]', params: { id: item.id } })}
            style={{ padding: space.md }}
          >
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '700' }}>{item.name}</Text>
              <Row gap={4}>
                {item.sameCrewAllDay ? <Badge label="צוות קבוע" tone="primary" /> : null}
                {item.mixedPlatoons ? <Badge label="מחלקות מעורבות" /> : null}
                {!item.showInPrint ? <Badge label="לא בהדפסה" /> : null}
                {item.disabled ? <Badge label="מושבתת" tone="warn" /> : null}
              </Row>
            </Row>
            <Muted style={{ marginTop: 4 }}>{summary(item)}</Muted>
          </Pressable>
          <Row style={{ borderTopWidth: 1, borderColor: colors.border, paddingHorizontal: space.sm, paddingVertical: 4, justifyContent: 'flex-end' }} gap={2}>
            <IconBtn name="arrow-up" label="הזזה למעלה" disabled={index === 0} onPress={() => update((d) => moveTask(d, item.id, -1))} />
            <IconBtn name="arrow-down" label="הזזה למטה" disabled={index === tasks.length - 1} onPress={() => update((d) => moveTask(d, item.id, 1))} />
            <IconBtn name="copy-outline" label="שכפול" onPress={() => update((d) => duplicateTask(d, item.id))} />
            <IconBtn
              name={item.disabled ? 'play-outline' : 'pause-outline'}
              label={item.disabled ? 'הפעלה' : 'השבתה זמנית'}
              onPress={() => update((d) => upsertTask(d, { ...item, disabled: !item.disabled }))}
            />
          </Row>
        </View>
      )}
    />
  );
}

/** Hours a soldier should work in a day; more is written in the notes and made up for the next day. */
function DailyLimit() {
  const data = useData();
  const update = useUpdate();
  const saved = String((data.settings.dailyLimitMin ?? 480) / 60);
  const [value, setValue] = useState(saved);
  const n = Number(value);
  const valid = value.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 24;
  return (
    <Card style={{ gap: 6 }}>
      <Field label="שעות עבודה ביום לחייל" value={value} onChangeText={setValue} keyboardType="numeric" error={valid ? undefined : 'בין 0 ל-24 (0 = בלי הגבלה)'} />
      <Muted>השיבוץ ישתדל שאף חייל לא יעבור את המספר הזה. מי שעובר אותו נרשם בהערות, ולמחרת הוא יקבל פחות שעות אם אפשר.</Muted>
      {valid && value.trim() !== saved ? (
        <Button title="שמירה" onPress={() => update((d) => ({ ...d, settings: { ...d.settings, dailyLimitMin: Math.round(n * 60) } }))} />
      ) : null}
    </Card>
  );
}

function IconBtn({ name, label, onPress, disabled }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} style={{ padding: 8, opacity: disabled ? 0.3 : 1 }}>
      <Row gap={4}>
        <Ionicons name={name} size={18} color={colors.primary} />
        <Text style={{ fontSize: 12, color: colors.primary }}>{label}</Text>
      </Row>
    </Pressable>
  );
}
