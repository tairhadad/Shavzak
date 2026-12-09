import Ionicons from '@expo/vector-icons/Ionicons';
import { cellCandidates } from '@shavzak/scheduler';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { contextFor, manualAssign, setNote, swap, toggleLock, unassign } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { dayLabel, fullName, hoursLabel, partLabel, LEVEL_LABELS, platoonColor, rangeLabel } from '@/ui/format';
import { Badge, Button, Muted, Row, Text, Title } from '@/ui/kit';
import { colors, radius, space } from '@/ui/theme';

export default function CellScreen() {
  const { key, shift: shiftId } = useLocalSearchParams<{ key: string; shift: string }>();
  const data = useData();
  const update = useUpdate();
  // the board stores the record before opening this screen
  const record = data.schedules[key];
  const [swapFrom, setSwapFrom] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [showBlocked, setShowBlocked] = useState(false);

  const sh = record?.shifts.find((s) => s.id === shiftId);
  const task = data.tasks.find((t) => t.id === sh?.taskId);
  const candidates = useMemo(() => {
    if (!sh || !record) return [];
    const ctx = contextFor(data, record);
    return cellCandidates(data, ctx.shifts, ctx.assignments, sh.id);
  }, [data, record, sh]);

  if (!record || !sh || !task) return <Muted style={{ padding: space.lg }}>המשמרת לא נמצאה</Muted>;

  const assigned = record.assignments.filter((a) => a.shiftId === sh.id);
  const ok = candidates.filter((c) => !c.alreadyInShift && c.ok);
  const blocked = candidates.filter((c) => !c.alreadyInShift && !c.ok);

  const add = async (soldierId: string, reasons: string[]) => {
    if (reasons.length && !(await confirm('לשבץ בכל זאת?', reasons.join('\n'), 'שיבוץ'))) return;
    update((d) => manualAssign(d, d.schedules[record.key] ?? record, sh.id, soldierId));
  };

  // ----- swap mode: choose the other assignment -----
  if (swapFrom) {
    const from = record.assignments.find((a) => a.id === swapFrom);
    const others = record.assignments.filter((a) => a.shiftId !== sh.id);
    const byShift = new Map<string, typeof others>();
    for (const a of others) byShift.set(a.shiftId, [...(byShift.get(a.shiftId) ?? []), a]);
    const fromName = fullName(data.soldiers.find((s) => s.id === from?.soldierId) ?? { firstName: '?', lastName: '' });
    return (
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.sm }}>
        <Title>החלפה של {fromName} עם…</Title>
        <Button title="ביטול" kind="secondary" onPress={() => setSwapFrom(null)} />
        {[...byShift.entries()]
          .sort((a, b) => (record.shifts.find((s) => s.id === a[0])?.start ?? 0) - (record.shifts.find((s) => s.id === b[0])?.start ?? 0))
          .map(([sid, list]) => {
            const s2 = record.shifts.find((s) => s.id === sid)!;
            const t2 = data.tasks.find((t) => t.id === s2.taskId);
            return (
              <View key={sid}>
                <Muted>
                  {t2?.name} {rangeLabel(s2.start, s2.end)}
                </Muted>
                <Row style={{ flexWrap: 'wrap' }} gap={6}>
                  {list.map((a) => {
                    const so = data.soldiers.find((x) => x.id === a.soldierId);
                    return (
                      <Button
                        key={a.id}
                        small
                        kind="secondary"
                        title={so ? fullName(so) : '?'}
                        onPress={() => {
                          update((d) => swap(d, record.key, swapFrom, a.id));
                          setSwapFrom(null);
                        }}
                      />
                    );
                  })}
                </Row>
              </View>
            );
          })}
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
      <View>
        <Title style={{ marginBottom: 2 }}>
          {task.name} {rangeLabel(sh.start, sh.end)}
        </Title>
        <Muted>
          {dayLabel(sh.day)} · {assigned.length}/{task.requiredSoldiers} חיילים
          {task.requiredCommanders ? ` · ${task.requiredCommanders} מפקדים` : ''}
          {task.requiredDrivers ? ` · ${task.requiredDrivers} נהגים` : ''}
        </Muted>
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ fontWeight: '700' }}>משובצים</Text>
        {!assigned.length ? <Muted>אין עדיין</Muted> : null}
        {assigned.map((a) => {
          const s = data.soldiers.find((x) => x.id === a.soldierId);
          return (
            <View key={a.id} style={{ backgroundColor: colors.card, borderRadius: radius, borderWidth: 1, borderColor: colors.border, padding: space.sm, gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row gap={6}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: s ? platoonColor(data.platoons, s.platoonId) : colors.disabled }} />
                  <Text>
                    {s ? fullName(s) : '?'}
                    {partLabel(a, sh)}
                  </Text>
                  {a.role !== 'soldier' ? <Badge label={a.role === 'commander' ? 'מפקד' : 'נהג'} tone="primary" /> : null}
                </Row>
                <Pressable accessibilityRole="button" accessibilityLabel={a.locked ? 'שחרור נעילה' : 'נעילה'} onPress={() => update((d) => toggleLock(d, record.key, a.id))} style={{ padding: 4 }}>
                  <Ionicons name={a.locked ? 'lock-closed' : 'lock-open-outline'} size={18} color={a.locked ? colors.text : colors.faint} />
                </Pressable>
              </Row>
              {a.note ? <Text style={{ fontSize: 13, backgroundColor: colors.note, padding: 4, borderRadius: 4 }}>{a.note}</Text> : null}
              {noteFor === a.id ? (
                <Row>
                  <TextInput
                    accessibilityLabel="הערה"
                    value={noteText}
                    onChangeText={setNoteText}
                    placeholder="למשל: עד 18:00 ואז אוריאל שורקי"
                    style={{ flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 8, textAlign: 'right' }}
                  />
                  <Button
                    small
                    title="שמירה"
                    onPress={() => {
                      update((d) => setNote(d, record.key, a.id, noteText));
                      setNoteFor(null);
                    }}
                  />
                </Row>
              ) : null}
              <Row gap={4} style={{ flexWrap: 'wrap' }}>
                <Button small kind="ghost" title="הסרה" onPress={() => update((d) => unassign(d, record.key, a.id))} />
                <Button small kind="ghost" title="החלף עם…" onPress={() => setSwapFrom(a.id)} />
                <Button
                  small
                  kind="ghost"
                  title={a.note ? 'עריכת הערה' : 'הערה'}
                  onPress={() => {
                    setNoteFor(a.id);
                    setNoteText(a.note ?? '');
                  }}
                />
              </Row>
            </View>
          );
        })}
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ fontWeight: '700' }}>זמינים ({ok.length})</Text>
        <Muted>ממוינים לפי שעות מנוחה. שיבוץ ידני ננעל, ו״שבץ אוטומטית״ ימלא סביבו.</Muted>
        {ok.map((c) => (
          <CandidateRow key={c.soldier.id} c={c} onPress={() => add(c.soldier.id, [])} />
        ))}
      </View>

      <View style={{ gap: 6 }}>
        <Pressable accessibilityRole="button" onPress={() => setShowBlocked((v) => !v)}>
          <Text style={{ fontWeight: '700', color: colors.muted }}>
            לא זמינים ({blocked.length}) {showBlocked ? '▲' : '▼'}
          </Text>
        </Pressable>
        {showBlocked ? blocked.map((c) => <CandidateRow key={c.soldier.id} c={c} onPress={() => add(c.soldier.id, c.reasons)} />) : null}
      </View>
    </ScrollView>
  );

  function CandidateRow({ c, onPress }: { c: (typeof candidates)[number]; onPress: () => void }) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => ({
          backgroundColor: pressed ? colors.disabled : c.ok ? colors.card : '#f3f4f6',
          borderRadius: radius,
          borderWidth: 1,
          borderColor: colors.border,
          padding: space.sm,
        })}
      >
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={6} style={{ flexShrink: 1 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: platoonColor(data.platoons, c.soldier.platoonId) }} />
            <Text style={{ color: c.ok ? colors.text : colors.faint }}>{fullName(c.soldier)}</Text>
            {c.soldier.commanderLevel > 0 ? <Badge label={LEVEL_LABELS[c.soldier.commanderLevel]} tone="primary" /> : null}
            {c.soldier.isDriver ? <Badge label="נהג" tone="ok" /> : null}
          </Row>
          <Muted>{hoursLabel(c.restBeforeMin)}</Muted>
        </Row>
        {c.reasons.map((r) => (
          <Muted key={r} style={{ fontSize: 12, marginTop: 2 }}>
            {r}
          </Muted>
        ))}
      </Pressable>
    );
  }
}
