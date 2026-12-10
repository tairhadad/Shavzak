import Ionicons from '@expo/vector-icons/Ionicons';
import { at, clockOf, morningReport, type Availability } from '@shavzak/scheduler';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, View } from 'react-native';
import { removeAvailability } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { daysFrom, fullName, instantLabel, KIND_LABELS, nowMinute, platoonColor, shortDayLabel, todayStr } from '@/ui/format';
import { Badge, Button, Chip, Empty, Muted, Row, Text } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

export default function HomeScreen() {
  const data = useData();
  const update = useUpdate();
  const days = useMemo(() => daysFrom(todayStr(), 14), []);
  const [day, setDay] = useState(days[0]);
  const [platoon, setPlatoon] = useState<string | 'all'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  const from = at(day, data.settings.dayStart);
  const to = from + 24 * 60;
  // today: who is away right now (someone back at 11:00 is on base from 11:00); other days: away any time that day
  const now = nowMinute();
  const tick = Math.floor(now / 5);
  const isToday = now >= from && now < to;
  const awayBySoldier = useMemo(() => {
    const m = new Map<string, Availability[]>();
    for (const a of data.availability) {
      const away = isToday ? a.from <= now && a.to > now : a.from < to && a.to > from;
      if (away) m.set(a.soldierId, [...(m.get(a.soldierId) ?? []), a]);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.availability, from, to, isToday, tick]);
  /** today only: back on base since the morning, and leaving later today */
  const { returned, leaving } = useMemo(() => {
    const returned = new Map<string, number>();
    const leaving = new Map<string, number>();
    if (isToday) {
      for (const a of data.availability) {
        if (a.to > from && a.to <= now) returned.set(a.soldierId, Math.max(returned.get(a.soldierId) ?? 0, a.to));
        if (a.from > now && a.from < to) leaving.set(a.soldierId, Math.min(leaving.get(a.soldierId) ?? Infinity, a.from));
      }
    }
    return { returned, leaving };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.availability, from, to, isToday, tick]);

  if (!data.soldiers.length) {
    return (
      <Empty title="אין עדיין חיילים" hint="מוסיפים חיילים במסך חיילים או מייבאים מהאקסל.">
        <Button title="ייבוא מהאקסל" onPress={() => router.push('/import')} />
      </Empty>
    );
  }

  const platoons = data.platoons.filter((p) => platoon === 'all' || p.id === platoon);
  const active = data.soldiers.filter((s) => s.active);
  const awayCount = active.filter((s) => awayBySoldier.has(s.id)).length;
  const toggle = (id: string) => setSelected((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: space.md, gap: space.sm, borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {days.map((d) => (
            <Chip key={d} label={shortDayLabel(d)} selected={d === day} onPress={() => setDay(d)} />
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Chip label="כל המחלקות" selected={platoon === 'all'} onPress={() => setPlatoon('all')} />
          {data.platoons.map((p) => (
            <Chip key={p.id} label={p.name} selected={platoon === p.id} onPress={() => setPlatoon(p.id)} />
          ))}
        </ScrollView>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Muted style={{ flex: 1 }}>
            {isToday
              ? `${awayCount} מתוך ${active.length} לא בבסיס עכשיו`
              : `${awayCount} מתוך ${active.length} לא בבסיס ב${shortDayLabel(day)} (מ-${data.settings.dayStart})`}
          </Muted>
          <Button
            title="דוח בוקר"
            kind="secondary"
            onPress={() => Share.share({ message: morningReport(data, day, platoon === 'all' ? undefined : platoon) })}
          />
        </Row>
        {active.some((s) => returned.has(s.id) && !awayBySoldier.has(s.id)) ? (
          <Text style={{ color: colors.ok }}>
            חזרו היום: {active.filter((s) => returned.has(s.id) && !awayBySoldier.has(s.id)).map(fullName).join(', ')}
          </Text>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: 100 }}>
        {platoons.map((p) => {
          const list = active.filter((s) => s.platoonId === p.id).sort((a, b) => fullName(a).localeCompare(fullName(b), 'he'));
          if (!list.length) return null;
          const allSel = list.every((s) => selected.includes(s.id));
          return (
            <View key={p.id} style={{ marginBottom: space.lg }}>
              <Row style={{ justifyContent: 'space-between', marginBottom: space.xs }}>
                <Row>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: platoonColor(data.platoons, p.id) }} />
                  <Text style={{ fontWeight: '700' }}>{p.name}</Text>
                </Row>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelected((x) => (allSel ? x.filter((id) => !list.some((s) => s.id === id)) : [...new Set([...x, ...list.map((s) => s.id)])]))}
                >
                  <Muted style={{ color: colors.primary }}>{allSel ? 'ביטול בחירה' : 'בחירת כל המחלקה'}</Muted>
                </Pressable>
              </Row>
              {list.map((s) => {
                const away = awayBySoldier.get(s.id) ?? [];
                const isSel = selected.includes(s.id);
                const all = data.availability.filter((a) => a.soldierId === s.id).sort((a, b) => a.from - b.from);
                return (
                  <View key={s.id} style={{ backgroundColor: colors.card, borderBottomWidth: 1, borderColor: colors.border }}>
                    <Row style={{ padding: space.md, justifyContent: 'space-between' }}>
                      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: isSel }} onPress={() => toggle(s.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1 }}>
                        <Ionicons name={isSel ? 'checkbox' : 'square-outline'} size={22} color={colors.primary} />
                        <Text>{fullName(s)}</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" onPress={() => setOpen(open === s.id ? null : s.id)}>
                        <Row gap={4}>
                          {away.length ? (
                            <Badge label={`${KIND_LABELS[away[0].kind]} עד ${instantLabel(Math.max(...away.map((a) => a.to)))}`} tone="warn" />
                          ) : returned.has(s.id) ? (
                            <Badge label={`חזר היום ${clockOf(returned.get(s.id)!)}`} tone="ok" />
                          ) : (
                            <Badge label="בבסיס" tone="ok" />
                          )}
                          {!away.length && leaving.has(s.id) ? <Badge label={`יוצא ${clockOf(leaving.get(s.id)!)}`} tone="warn" /> : null}
                          <Ionicons name={open === s.id ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
                        </Row>
                      </Pressable>
                    </Row>
                    {open === s.id ? (
                      <View style={{ paddingHorizontal: space.md, paddingBottom: space.md, gap: 6 }}>
                        {all.length ? (
                          all.map((a) => (
                            <Row key={a.id} style={{ justifyContent: 'space-between' }}>
                              <Muted>
                                {KIND_LABELS[a.kind]}: {instantLabel(a.from)} עד {instantLabel(a.to)}
                                {a.note ? ` (${a.note})` : ''}
                              </Muted>
                              <Button
                                small
                                kind="ghost"
                                title="מחיקה"
                                onPress={async () => {
                                  if (await confirm('למחוק את הרישום?')) update((d) => removeAvailability(d, a.id));
                                }}
                              />
                            </Row>
                          ))
                        ) : (
                          <Muted>אין רישומים</Muted>
                        )}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          );
        })}
      </ScrollView>

      {selected.length ? (
        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderColor: colors.border }}>
          <Row>
            <Button
              title={`סימון יציאה ל-${selected.length} חיילים`}
              onPress={() => router.push({ pathname: '/leave', params: { ids: selected.join(','), day } })}
              style={{ flex: 1 }}
            />
            <Button title="ניקוי" kind="secondary" onPress={() => setSelected([])} />
          </Row>
        </View>
      ) : null}
    </View>
  );
}
