import { addDays, at, type AvailabilityKind } from '@shavzak/scheduler';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { addAvailability } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { daysFrom, fullName, isValidClock, KIND_LABELS, shortDayLabel, todayStr } from '@/ui/format';
import { Button, Chip, Choice, Field, Muted, Row, Text, Title } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

export default function LeaveForm() {
  const { ids, day } = useLocalSearchParams<{ ids: string; day?: string }>();
  const data = useData();
  const update = useUpdate();
  const soldierIds = (ids ?? '').split(',').filter(Boolean);
  const soldiers = data.soldiers.filter((s) => soldierIds.includes(s.id));
  const days = useMemo(() => daysFrom(addDays(todayStr(), -7), 30), []);

  const [kind, setKind] = useState<AvailabilityKind>('home');
  const [leaveDay, setLeaveDay] = useState(day ?? todayStr());
  const [leaveTime, setLeaveTime] = useState(data.settings.leaveTime);
  const [returnDay, setReturnDay] = useState(addDays(day ?? todayStr(), 3));
  const [returnTime, setReturnTime] = useState(data.settings.returnTime);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const timesOk = isValidClock(leaveTime) && isValidClock(returnTime);
  const from = timesOk ? at(leaveDay, leaveTime) : NaN;
  const to = timesOk ? at(returnDay, returnTime) : NaN;
  const orderOk = timesOk && to > from;

  const save = () => {
    setTried(true);
    if (!orderOk || !soldiers.length) return;
    update((d) => addAvailability(d, soldiers.map((s) => ({ soldierId: s.id, from, to, kind, note: note.trim() || undefined }))));
    router.back();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg }}>
      <Title>{soldiers.length === 1 ? fullName(soldiers[0]) : `${soldiers.length} חיילים`}</Title>
      {soldiers.length > 1 ? <Muted style={{ marginBottom: space.md }}>{soldiers.map(fullName).join(', ')}</Muted> : null}

      <Choice<AvailabilityKind>
        label="סוג"
        options={(['home', 'sick', 'course', 'other'] as AvailabilityKind[]).map((k) => ({ value: k, label: KIND_LABELS[k] }))}
        value={kind}
        onChange={setKind}
      />

      <DayPicker label="יציאה" days={days} value={leaveDay} onChange={(d) => { setLeaveDay(d); if (returnDay <= d) setReturnDay(addDays(d, 1)); }} />
      <Field label="שעת יציאה" value={leaveTime} onChangeText={setLeaveTime} error={tried && !isValidClock(leaveTime) ? 'HH:mm' : undefined} />
      <DayPicker label="חזרה" days={days.filter((d) => d >= leaveDay)} value={returnDay} onChange={setReturnDay} />
      <Field label="שעת חזרה" value={returnTime} onChangeText={setReturnTime} error={tried && !isValidClock(returnTime) ? 'HH:mm' : undefined} />
      {kind === 'home' ? (
        <Muted style={{ marginBottom: space.md }}>
          ביום החזרה החייל ישובץ רק ממשמרת שמתחילה ב-{data.settings.earliestShiftAfterReturn} ומעלה (לפי ההגדרות), ובלילה שלפני היציאה ינסה הסולבר להשאיר אותו פנוי {data.settings.preLeaveSleepWindow.from}-{data.settings.preLeaveSleepWindow.to}.
        </Muted>
      ) : null}
      <Field label="הערה (לא חובה)" value={note} onChangeText={setNote} />
      {tried && timesOk && !orderOk ? <Text style={{ color: colors.danger, marginBottom: space.sm }}>החזרה חייבת להיות אחרי היציאה</Text> : null}
      <Row>
        <Button title="שמירה" onPress={save} style={{ flex: 1 }} />
        <Button title="ביטול" kind="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
      </Row>
    </ScrollView>
  );
}

function DayPicker({ label, days, value, onChange }: { label: string; days: string[]; value: string; onChange: (d: string) => void }) {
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
