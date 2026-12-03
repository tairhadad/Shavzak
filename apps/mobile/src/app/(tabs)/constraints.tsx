import { describeConstraint, normalizeHe, type Constraint } from '@shavzak/scheduler';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, TextInput, View } from 'react-native';
import { removeConstraint, setConstraintHard } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { fullName } from '@/ui/format';
import { Badge, Button, Chip, Empty, Muted, Row, Text } from '@/ui/kit';
import { colors, radius, space } from '@/ui/theme';

export default function ConstraintsScreen() {
  const data = useData();
  const update = useUpdate();
  const [q, setQ] = useState('');
  const [taskId, setTaskId] = useState<string | undefined>();

  const rows = useMemo(() => {
    const needle = normalizeHe(q);
    return data.constraints
      .map((c) => ({ c, text: describeConstraint(c, data) }))
      .filter(({ c, text }) => {
        if (taskId && !c.taskIds?.includes(taskId)) return false;
        if (!needle) return true;
        const names = [c.soldierId, c.otherSoldierId].map((id) => data.soldiers.find((s) => s.id === id)).filter(Boolean).map((s) => fullName(s!));
        return [text, ...names].some((t) => normalizeHe(t).includes(needle));
      })
      .sort((a, b) => a.text.localeCompare(b.text, 'he'));
  }, [data, q, taskId]);

  if (!data.constraints.length) {
    return (
      <Empty title="אין עדיין אילוצים" hint="אילוץ הוא כלל שהשיבוץ האוטומטי מכבד, למשל ״שמעון לא בש.ג. בלילה״. אפשר להוסיף ידנית או לבקש מהעוזר.">
        <Button title="אילוץ חדש" onPress={() => router.push('/constraint/new')} />
        <Button title="לעוזר" kind="secondary" onPress={() => router.push('/assistant')} />
      </Empty>
    );
  }

  const usedTasks = data.tasks.filter((t) => data.constraints.some((c) => c.taskIds?.includes(t.id)));
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: space.md, gap: space.sm, backgroundColor: colors.card, borderBottomWidth: 1, borderColor: colors.border }}>
        <Button title="אילוץ חדש" onPress={() => router.push('/constraint/new')} />
        <TextInput
          accessibilityLabel="סינון לפי חייל"
          placeholder="סינון לפי חייל או טקסט"
          placeholderTextColor={colors.faint}
          value={q}
          onChangeText={setQ}
          style={{ backgroundColor: colors.bg, borderRadius: radius, borderWidth: 1, borderColor: colors.border, padding: 10, textAlign: 'right' }}
        />
        {usedTasks.length ? (
          <Row style={{ flexWrap: 'wrap' }} gap={6}>
            <Chip label="כל המשימות" selected={!taskId} onPress={() => setTaskId(undefined)} />
            {usedTasks.map((t) => (
              <Chip key={t.id} label={t.name} selected={taskId === t.id} onPress={() => setTaskId(t.id)} />
            ))}
          </Row>
        ) : null}
        <Muted>
          {rows.length} מתוך {data.constraints.length} · חובה = השיבוץ לעולם לא שובר. העדפה = מנסה לכבד.
        </Muted>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.c.id}
        contentContainerStyle={{ padding: space.md, gap: space.sm, paddingBottom: space.xl }}
        renderItem={({ item }) => (
          <Item
            c={item.c}
            text={item.text}
            onHard={(v) => update((d) => setConstraintHard(d, item.c.id, v))}
            onDelete={async () => {
              if (await confirm('למחוק את האילוץ?', item.text, 'מחיקה')) update((d) => removeConstraint(d, item.c.id));
            }}
          />
        )}
      />
    </View>
  );
}

function Item({ c, text, onHard, onDelete }: { c: Constraint; text: string; onHard: (v: boolean) => void; onDelete: () => void }) {
  return (
    <View style={{ backgroundColor: colors.card, borderRadius: radius, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="עריכת האילוץ"
        onPress={() => router.push({ pathname: '/constraint/[id]', params: { id: c.id } })}
        style={({ pressed }) => ({ backgroundColor: pressed ? colors.disabled : undefined, padding: space.md, paddingBottom: space.sm, gap: 6 })}
      >
        <Text style={{ fontWeight: '600' }}>{text}</Text>
        {c.source === 'ai' && c.originalText && c.type !== 'custom' ? <Muted>הבקשה: ״{c.originalText}״</Muted> : null}
      </Pressable>
      <Row style={{ justifyContent: 'space-between', paddingHorizontal: space.md, paddingBottom: space.sm }}>
        <Row gap={6}>
          {c.source === 'ai' ? <Badge label="AI" tone="primary" /> : null}
          <Badge label={c.hard ? 'חובה' : 'העדפה'} tone={c.hard ? 'danger' : 'muted'} />
        </Row>
        <Row gap={4}>
          <Button small kind="ghost" title={c.hard ? 'להפוך להעדפה' : 'להפוך לחובה'} onPress={() => onHard(!c.hard)} />
          <Button small kind="ghost" title="מחיקה" onPress={onDelete} />
        </Row>
      </Row>
    </View>
  );
}
