import Ionicons from '@expo/vector-icons/Ionicons';
import {
  addDays,
  at,
  nextPublicationPeriod,
  periodsBetween,
  platoonTasksMessage,
  validate,
  type Period,
  type ScheduleNote,
  type Shift,
  type Violation,
} from '@shavzak/scheduler';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, View } from 'react-native';
import { periodKey } from '@/data/model';
import { contextFor, getOrCreateSchedule, publish, runSolve, sortedTasks } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm, notify } from '@/ui/confirm';
import { dayLabel, fullName, partLabel, platoonColor, rangeLabel, shortDayLabel, timesLabel, todayStr, uniqueTexts } from '@/ui/format';
import { Badge, Button, Card, Chip, Empty, Muted, Row, Text } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

export default function BoardScreen() {
  const data = useData();
  const update = useUpdate();
  const today = todayStr();
  const periods = useMemo(() => periodsBetween(addDays(today, -3), addDays(today, 10), data.settings), [today, data.settings]);
  const [key, setKey] = useState(() => periodKey(nextPublicationPeriod(today, data.settings)));
  const period: Period = periods.find((p) => periodKey(p) === key) ?? data.schedules[key]?.period ?? nextPublicationPeriod(today, data.settings);
  const rec = data.schedules[key] ?? getOrCreateSchedule(data, period);
  const [day, setDay] = useState(period.days[0]);
  const shownDay = period.days.includes(day) ? day : period.days[0];
  const [busy, setBusy] = useState(false);
  const [showIssues, setShowIssues] = useState(false);

  const violations = useMemo(() => {
    const ctx = contextFor(data, rec);
    return validate(data, ctx.shifts, ctx.assignments, { period: rec.period });
  }, [data, rec]);
  const errors = violations.filter((v) => v.severity === 'error');
  const warnings = violations.filter((v) => v.severity === 'warning');
  const problemShifts = useMemo(() => {
    const m = new Map<string, Violation['severity']>();
    for (const v of violations) for (const id of v.shiftIds) if (m.get(id) !== 'error') m.set(id, v.severity);
    return m;
  }, [violations]);

  if (!data.soldiers.length || !data.tasks.length) {
    return (
      <Empty title="ברוכים הבאים לשבצ״ק" hint="כדי להתחיל צריך חיילים ומשימות. הדרך המהירה: ייבוא קובץ האקסל הקיים.">
        <Button title="ייבוא מהאקסל" onPress={() => router.push('/import')} />
      </Empty>
    );
  }

  const autoSolve = async () => {
    const hasManual = rec.assignments.some((a) => !a.locked);
    if (rec.status === 'published' && hasManual && !(await confirm('לשבץ מחדש?', 'השבצ״ק כבר פורסם. שיבוצים נעולים יישארו, השאר עשויים להשתנות.'))) return;
    setBusy(true);
    // let the spinner render before the solver blocks the JS thread
    requestAnimationFrame(() =>
      setTimeout(() => {
        let unfilled = 0;
        let ms = 0;
        update((d) => {
          const r = runSolve(d, period);
          unfilled = r.result.unfilled.length;
          ms = r.result.stats.elapsedMs;
          return r.data;
        });
        setBusy(false);
        if (unfilled) notify('השיבוץ הושלם חלקית', `${unfilled} מקומות לא אוישו, כי אין חייל שמתאים בלי לשבור אילוץ. הפירוט מופיע ברשימת הבעיות.`);
        else if (ms > 0) setShowIssues(false);
      }, 30),
    );
  };

  const doPublish = async () => {
    if (errors.length && !(await confirm(`יש ${errors.length} שגיאות`, 'לפרסם בכל זאת?', 'פרסום'))) return;
    update((d) => publish(d.schedules[rec.key] ? d : { ...d, schedules: { ...d.schedules, [rec.key]: rec } }, rec.key));
  };

  const sharePlatoon = (platoonId: string) => {
    const ctx = contextFor(data, rec);
    Share.share({ message: platoonTasksMessage(data, ctx.shifts, ctx.assignments, shownDay, platoonId) });
  };

  // a shift running into the next day shows there too, each day with its own part (14:00-06:00, then 06:00-14:00)
  const dayFrom = at(shownDay, data.settings.dayStart);
  const dayTo = dayFrom + 24 * 60;
  const dayShifts = rec.shifts.filter((s) => s.day === shownDay || (s.start < dayTo && s.end > dayFrom));
  const partOf = (s: Shift): [number, number] => [Math.max(s.start, dayFrom), Math.min(s.end, dayTo)];
  const tasks = sortedTasks(data.tasks).filter((t) => dayShifts.some((s) => s.taskId === t.id));

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space.xl }}>
      <View style={{ backgroundColor: colors.card, padding: space.md, gap: space.sm, borderBottomWidth: 1, borderColor: colors.border }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {periods.map((p) => {
            const k = periodKey(p);
            const st = data.schedules[k]?.status;
            return (
              <Chip
                key={k}
                label={`${p.days.map(shortDayLabel).join(' + ')}${st === 'published' ? ' ✓' : ''}`}
                selected={k === key}
                onPress={() => {
                  setKey(k);
                  setDay(p.days[0]);
                }}
              />
            );
          })}
        </ScrollView>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Row gap={6}>
            {rec.status === 'published' ? <Badge label={`פורסם (גרסה ${rec.version})`} tone="ok" /> : <Badge label="טיוטה" />}
            <Pressable accessibilityRole="button" onPress={() => setShowIssues((v) => !v)}>
              <Row gap={6}>
                <Badge label={`${errors.length} שגיאות`} tone={errors.length ? 'danger' : 'muted'} />
                <Badge label={`${warnings.length} אזהרות`} tone={warnings.length ? 'warn' : 'muted'} />
                {rec.notes?.length ? <Badge label={`${rec.notes.length} הערות`} /> : null}
              </Row>
            </Pressable>
          </Row>
        </Row>
        <Row>
          <Button title="שבץ אוטומטית" onPress={autoSolve} busy={busy} style={{ flex: 1 }} />
          <Button title="פרסם" kind="secondary" onPress={doPublish} disabled={busy || !rec.assignments.length} style={{ flex: 1 }} />
          <Button
            title="ייצא PDF"
            kind="secondary"
            onPress={() => router.push({ pathname: '/export', params: { key: rec.key } })}
            disabled={busy || !rec.assignments.length}
            style={{ flex: 1 }}
          />
        </Row>
        {rec.assignments.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
            <Muted style={{ fontSize: 12 }}>הודעת משימות:</Muted>
            {data.platoons.map((p) => (
              <Chip key={p.id} label={p.name} onPress={() => sharePlatoon(p.id)} />
            ))}
          </ScrollView>
        ) : null}
        {showIssues ? <Issues violations={violations} unfilled={rec.unfilled} notes={rec.notes ?? []} /> : null}
        {period.days.length > 1 ? (
          <Row gap={6}>
            {period.days.map((d) => (
              <Chip key={d} label={shortDayLabel(d)} selected={d === shownDay} onPress={() => setDay(d)} />
            ))}
          </Row>
        ) : null}
      </View>

      <Text style={{ fontSize: 17, fontWeight: '700', textAlign: 'center', marginVertical: space.md }}>{dayLabel(shownDay)}</Text>
      <View style={{ paddingHorizontal: space.md, gap: space.md }}>
        {tasks.map((t) => {
          const shifts = dayShifts.filter((s) => s.taskId === t.id).sort((a, b) => a.start - b.start);
          return (
            <Card key={t.id} style={{ padding: space.sm }}>
              <Row style={{ justifyContent: 'space-between', marginBottom: space.xs }}>
                <Text style={{ fontWeight: '700' }}>{t.name}</Text>
                <Muted>
                  {t.requiredSoldiers} חיילים{t.requiredCommanders ? ` · ${t.requiredCommanders} מפקדים` : ''}
                </Muted>
              </Row>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {shifts.map((s) => (
                  <Cell key={s.id} shift={s} recKey={rec.key} problem={problemShifts.get(s.id)} required={t.requiredSoldiers} />
                ))}
              </ScrollView>
            </Card>
          );
        })}
      </View>
    </ScrollView>
  );

  function Cell({ shift, recKey, problem, required }: { shift: Shift; recKey: string; problem?: Violation['severity']; required: number }) {
    const list = rec.assignments.filter((a) => a.shiftId === shift.id);
    const missing = required - list.length;
    const border = problem === 'error' ? colors.danger : problem === 'warning' ? colors.warn : colors.border;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`משמרת ${rangeLabel(...partOf(shift))}`}
        onPress={() => {
          if (!data.schedules[recKey]) update((d) => (d.schedules[recKey] ? d : { ...d, schedules: { ...d.schedules, [recKey]: rec } }));
          router.push({ pathname: '/cell', params: { key: recKey, shift: shift.id } });
        }}
        style={({ pressed }) => ({
          width: 132,
          minHeight: 70,
          borderWidth: problem ? 2 : 1,
          borderColor: border,
          borderRadius: 8,
          padding: 6,
          backgroundColor: pressed ? colors.disabled : colors.card,
          gap: 3,
        })}
      >
        <Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center' }}>{rangeLabel(...partOf(shift))}</Text>
        {list.map((a) => {
          const s = data.soldiers.find((x) => x.id === a.soldierId);
          if (a.note) return <Text key={a.id} style={{ fontSize: 12, backgroundColor: colors.note, borderRadius: 4, paddingHorizontal: 4 }}>{a.note}</Text>;
          return (
            <Row key={a.id} gap={3} style={{ backgroundColor: s ? platoonColor(data.platoons, s.platoonId) : colors.disabled, borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 }}>
              {a.locked ? <Ionicons name="lock-closed" size={10} color={colors.muted} /> : null}
              <Text style={{ fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
                {s ? fullName(s) : '?'}
                {partLabel(a, shift)}
                {a.role === 'commander' ? ' (מ)' : a.role === 'driver' ? ' (נ)' : ''}
              </Text>
            </Row>
          );
        })}
        {missing > 0 ? <Text style={{ fontSize: 12, color: colors.danger, textAlign: 'center' }}>{list.length ? `חסרים ${missing}` : '--'}</Text> : null}
      </Pressable>
    );
  }
}

function Issues({ violations, unfilled, notes }: { violations: Violation[]; unfilled: string[]; notes: ScheduleNote[] }) {
  const order = { error: 0, warning: 1, info: 2 } as const;
  // the same message once, with a count (an empty seat is reported per seat)
  const empty = uniqueTexts(unfilled, (u) => u);
  const shown = new Set(empty.map((u) => u.text));
  const sorted = uniqueTexts(
    [...violations].sort((a, b) => order[a.severity] - order[b.severity]),
    (v) => v.message,
  ).filter((v) => !shown.has(v.text));
  const uniqueNotes = uniqueTexts(notes, (n) => n.text);
  if (!sorted.length && !empty.length && !uniqueNotes.length) return <Muted>אין בעיות 👍</Muted>;
  return (
    <View style={{ gap: 4 }}>
      {empty.map((u) => (
        <Text key={u.text} style={{ fontSize: 13, color: colors.danger }}>
          • {u.text}
          {timesLabel(u.count)}
        </Text>
      ))}
      {sorted.slice(0, 60).map(({ item: v, text, count }) => (
        <Text key={text} style={{ fontSize: 13, color: v.severity === 'error' ? colors.danger : v.severity === 'warning' ? colors.warn : colors.muted }}>
          • {text}
          {timesLabel(count)}
        </Text>
      ))}
      {sorted.length > 60 ? <Muted>ועוד {sorted.length - 60}…</Muted> : null}
      {uniqueNotes.length ? <Text style={{ fontSize: 13, fontWeight: '600', marginTop: 4 }}>הערות (יודפסו בשבצ״ק)</Text> : null}
      {uniqueNotes.map((n) => (
        <Text key={n.text} style={{ fontSize: 13 }}>
          • {n.text}
          {timesLabel(n.count)}
        </Text>
      ))}
    </View>
  );
}
