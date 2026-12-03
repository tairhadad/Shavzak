import { CONSTRAINT_TYPE_LABELS, CONSTRAINT_TYPES, addDays, describeConstraint, type Constraint, type ConstraintType } from '@shavzak/scheduler';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useDrafts } from '@/data/drafts';
import { newId, removeConstraint, upsertConstraint } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { daysFrom, isValidClock, shortDayLabel, todayStr } from '@/ui/format';
import { Button, Card, Chip, Choice, Field, Muted, Row, SwitchRow, Text } from '@/ui/kit';
import { SoldierPicker } from '@/ui/SoldierPicker';
import { colors, space } from '@/ui/theme';

type Scope = 'soldier' | 'platoon' | 'commanders' | 'all';

/** Back to the list; also works when the form was opened directly (no history). */
const close = () => (router.canGoBack() ? router.back() : router.replace('/constraints'));

const USES_TASKS: ConstraintType[] = ['cannot_task', 'only_task', 'cannot_time'];
const USES_TIME: ConstraintType[] = ['cannot_task', 'cannot_time', 'only_task', 'no_night'];
const PAIRS: ConstraintType[] = ['pair_apart', 'pair_together'];

export default function ConstraintForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const update = useUpdate();
  const draft = useDrafts((s) => s.constraint);
  const setDraft = useDrafts((s) => s.setConstraint);
  const existing = data.constraints.find((c) => c.id === id);
  const init: Partial<Constraint> = existing ?? (id === 'new' && draft ? draft : {});

  const [type, setType] = useState<ConstraintType>(init.type ?? 'cannot_task');
  const [scope, setScope] = useState<Scope>(init.soldierId ? 'soldier' : init.minCommanderLevel ? 'commanders' : init.platoonId ? 'platoon' : id === 'new' && !draft ? 'soldier' : 'all');
  const [soldierId, setSoldierId] = useState(init.soldierId);
  const [otherSoldierId, setOtherSoldierId] = useState(init.otherSoldierId);
  const [platoonId, setPlatoonId] = useState(init.platoonId);
  const [level, setLevel] = useState<1 | 2>((init.minCommanderLevel as 1 | 2) ?? 1);
  const [taskIds, setTaskIds] = useState<string[]>(init.taskIds ?? []);
  const [dated, setDated] = useState(!!init.dateRange);
  const [from, setFrom] = useState(init.dateRange?.from ?? addDays(todayStr(), 1));
  const [to, setTo] = useState(init.dateRange?.to ?? addDays(todayStr(), 1));
  const [timed, setTimed] = useState(!!init.timeWindow);
  const [timeFrom, setTimeFrom] = useState(init.timeWindow?.from ?? '02:00');
  const [timeTo, setTimeTo] = useState(init.timeWindow?.to ?? '06:00');
  const [value, setValue] = useState(init.value === undefined ? '' : String(init.type === 'min_rest' ? init.value / 60 : init.value));
  const [text, setText] = useState(init.originalText ?? '');
  const [hard, setHard] = useState(init.hard ?? true);
  const [tried, setTried] = useState(false);

  // the draft is consumed once
  useEffect(() => () => setDraft(null), [setDraft]);

  const days = useMemo(() => {
    const base = daysFrom(addDays(todayStr(), -1), 31);
    return [...new Set([...base, from, to])].sort();
  }, [from, to]);

  const isPair = PAIRS.includes(type);
  const useTime = USES_TIME.includes(type) && (timed || type === 'cannot_time');
  const effScope: Scope = isPair ? 'soldier' : scope;
  const num = Number(value);

  const errors: string[] = [];
  if (effScope === 'soldier' && !soldierId) errors.push('בחרו חייל');
  if (effScope === 'platoon' && !platoonId) errors.push('בחרו מחלקה');
  if (isPair && (!otherSoldierId || otherSoldierId === soldierId)) errors.push('בחרו חייל שני');
  if ((type === 'cannot_task' || type === 'only_task') && !taskIds.length) errors.push('בחרו לפחות משימה אחת');
  if (useTime && (!isValidClock(timeFrom) || !isValidClock(timeTo))) errors.push('שעות בפורמט HH:mm');
  if (type === 'max_shifts_per_day' && !(Number.isInteger(num) && num >= 1)) errors.push('מספר משמרות: מספר שלם, 1 ומעלה');
  if (type === 'min_rest' && !(num > 0 && num <= 48)) errors.push('שעות מנוחה: בין 1 ל-48');
  if (type === 'custom' && !text.trim()) errors.push('כתבו את האילוץ');
  if (dated && to < from) errors.push('תאריך הסיום לפני ההתחלה');

  const built: Constraint = {
    id: existing?.id ?? 'preview',
    type,
    hard,
    source: existing?.source ?? (draft && id === 'new' ? 'ai' : 'manual'),
    ...(effScope === 'soldier' && soldierId ? { soldierId } : {}),
    ...((effScope === 'platoon' || effScope === 'commanders') && platoonId ? { platoonId } : {}),
    ...(effScope === 'commanders' ? { minCommanderLevel: level } : {}),
    ...(isPair && otherSoldierId ? { otherSoldierId } : {}),
    ...(USES_TASKS.includes(type) && taskIds.length ? { taskIds } : {}),
    ...(dated ? { dateRange: { from, to } } : {}),
    ...(useTime ? { timeWindow: { from: timeFrom, to: timeTo } } : {}),
    ...(type === 'max_shifts_per_day' ? { value: num } : type === 'min_rest' ? { value: Math.round(num * 60) } : {}),
    ...(type === 'custom' || (existing?.originalText ?? draft?.originalText) ? { originalText: type === 'custom' ? text.trim() : existing?.originalText ?? draft?.originalText } : {}),
  };

  const save = () => {
    setTried(true);
    if (errors.length) return;
    update((d) => upsertConstraint(d, { ...built, id: existing?.id ?? newId('c') }));
    setDraft(null);
    close();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg }}>
      <Choice<ConstraintType> label="סוג" options={CONSTRAINT_TYPES.map((t) => ({ value: t, label: CONSTRAINT_TYPE_LABELS[t] }))} value={type} onChange={setType} />

      {!isPair ? (
        <Choice<Scope>
          label="על מי"
          options={[
            { value: 'soldier', label: 'חייל' },
            { value: 'platoon', label: 'מחלקה' },
            { value: 'commanders', label: 'מפקדים' },
            { value: 'all', label: 'כולם' },
          ]}
          value={scope}
          onChange={setScope}
        />
      ) : null}

      {effScope === 'soldier' ? <SoldierPicker label={isPair ? 'חייל ראשון' : 'חייל'} soldiers={data.soldiers} platoons={data.platoons} value={soldierId} onChange={setSoldierId} /> : null}
      {isPair ? <SoldierPicker label="חייל שני" soldiers={data.soldiers} platoons={data.platoons} value={otherSoldierId} onChange={setOtherSoldierId} exclude={soldierId} /> : null}
      {effScope === 'commanders' ? (
        <Choice<1 | 2>
          label="רמה"
          options={[
            { value: 1, label: 'מפקדים ומעלה' },
            { value: 2, label: 'קצינים' },
          ]}
          value={level}
          onChange={setLevel}
        />
      ) : null}
      {effScope === 'platoon' || effScope === 'commanders' ? (
        <View style={{ marginBottom: space.md }}>
          <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{effScope === 'commanders' ? 'מחלקה (לא חובה)' : 'מחלקה'}</Text>
          <Row style={{ flexWrap: 'wrap' }} gap={6}>
            {effScope === 'commanders' ? <Chip label="כל המחלקות" selected={!platoonId} onPress={() => setPlatoonId(undefined)} /> : null}
            {data.platoons.map((p) => (
              <Chip key={p.id} label={p.name} selected={platoonId === p.id} onPress={() => setPlatoonId(p.id)} />
            ))}
          </Row>
        </View>
      ) : null}

      {USES_TASKS.includes(type) ? (
        <View style={{ marginBottom: space.md }}>
          <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{type === 'cannot_time' ? 'רק במשימות (לא חובה)' : 'משימות'}</Text>
          <Row style={{ flexWrap: 'wrap' }} gap={6}>
            {data.tasks
              .filter((t) => !t.disabled || taskIds.includes(t.id))
              .sort((a, b) => a.order - b.order)
              .map((t) => (
                <Chip key={t.id} label={t.name} selected={taskIds.includes(t.id)} onPress={() => setTaskIds((x) => (x.includes(t.id) ? x.filter((y) => y !== t.id) : [...x, t.id]))} />
              ))}
          </Row>
        </View>
      ) : null}

      {USES_TIME.includes(type) ? (
        <>
          <SwitchRow
            label={type === 'no_night' ? 'שעות לילה אחרות' : 'רק בשעות מסוימות'}
            hint={type === 'no_night' ? `ברירת המחדל: ${data.settings.nightWindow.from}-${data.settings.nightWindow.to}` : undefined}
            value={useTime}
            onChange={setTimed}
          />
          {useTime ? (
            <Row>
              <View style={{ flex: 1 }}>
                <Field label="משעה" value={timeFrom} onChangeText={setTimeFrom} error={tried && !isValidClock(timeFrom) ? 'HH:mm' : undefined} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="עד שעה" value={timeTo} onChangeText={setTimeTo} error={tried && !isValidClock(timeTo) ? 'HH:mm' : undefined} />
              </View>
            </Row>
          ) : null}
        </>
      ) : null}

      {type === 'max_shifts_per_day' ? <Field label="לכל היותר משמרות ביום" value={value} onChangeText={setValue} keyboardType="numeric" /> : null}
      {type === 'min_rest' ? <Field label="שעות מנוחה לפחות בין משמרות" value={value} onChangeText={setValue} keyboardType="numeric" /> : null}
      {type === 'custom' ? (
        <>
          <Field label="האילוץ במילים" value={text} onChangeText={setText} multiline />
          <Muted style={{ marginTop: -space.sm, marginBottom: space.md }}>אילוץ חופשי נשמר לתיעוד בלבד. השיבוץ האוטומטי לא אוכף אותו.</Muted>
        </>
      ) : null}

      <SwitchRow label="רק בתאריכים מסוימים" hint={dated ? undefined : 'כבוי = כל יום, עד שמוחקים'} value={dated} onChange={setDated} />
      {dated ? (
        <>
          <DayRow label="מיום" days={days} value={from} onChange={(d) => { setFrom(d); if (to < d) setTo(d); }} />
          <DayRow label="עד יום (כולל)" days={days.filter((d) => d >= from)} value={to} onChange={setTo} />
        </>
      ) : null}

      <SwitchRow label="חובה" hint={hard ? 'השיבוץ האוטומטי לעולם לא ישבור' : 'העדפה: השיבוץ ינסה לכבד'} value={hard} onChange={setHard} />

      <Card style={{ marginBottom: space.md, backgroundColor: colors.bg }}>
        <Muted>יוצג כך:</Muted>
        <Text style={{ fontWeight: '600' }}>{describeConstraint(built, data)}</Text>
      </Card>
      {tried && errors.length ? <Text style={{ color: colors.danger, marginBottom: space.sm }}>{errors.join(' · ')}</Text> : null}

      <Row>
        <Button title="שמירה" onPress={save} style={{ flex: 1 }} />
        <Button title="ביטול" kind="secondary" onPress={() => close()} style={{ flex: 1 }} />
      </Row>
      {existing ? (
        <Button
          title="מחיקת האילוץ"
          kind="ghost"
          style={{ marginTop: space.md }}
          onPress={async () => {
            if (await confirm('למחוק את האילוץ?', describeConstraint(existing, data), 'מחיקה')) {
              update((d) => removeConstraint(d, existing.id));
              close();
            }
          }}
        />
      ) : null}
    </ScrollView>
  );
}

function DayRow({ label, days, value, onChange }: { label: string; days: string[]; value: string; onChange: (d: string) => void }) {
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {days.map((d) => (
          <Chip key={d} label={shortDayLabel(d)} selected={d === value} onPress={() => onChange(d)} />
        ))}
      </ScrollView>
    </View>
  );
}
