import type { Task } from '@shavzak/scheduler';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { isTaskNameTaken, newId, removeTask, upsertTask } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { isValidClock } from '@/ui/format';
import { formatQuals, parseQuals } from '@/data/quals';
import { Button, Chip, Choice, Field, Muted, Row, SwitchRow, Text, Title } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));
const str = (n: number | undefined) => (n === undefined ? '' : String(n));

export default function TaskForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const update = useUpdate();
  const t = data.tasks.find((x) => x.id === id);

  const [name, setName] = useState(t?.name ?? '');
  const [hours, setHours] = useState(t ? str(t.shiftDurationMin / 60) : '4');
  const [start, setStart] = useState(t?.firstShiftStart ?? data.settings.dayStart);
  const [windowOn, setWindowOn] = useState(!!t?.activeWindow);
  const [winFrom, setWinFrom] = useState(t?.activeWindow?.from ?? '22:00');
  const [winTo, setWinTo] = useState(t?.activeWindow?.to ?? '06:00');
  const [days, setDays] = useState<number[]>(t?.activeDays ?? []);
  const [soldiers, setSoldiers] = useState(str(t?.requiredSoldiers ?? 1));
  const [commanders, setCommanders] = useState(str(t?.requiredCommanders ?? 0));
  const [minLevel, setMinLevel] = useState<1 | 2>(t?.minCommanderLevel ?? 1);
  const [drivers, setDrivers] = useState(str(t?.requiredDrivers ?? 0));
  const [quals, setQuals] = useState(formatQuals(t?.requiredQualifications));
  const [rest, setRest] = useState(t?.restAfterMin === undefined ? '' : str(t.restAfterMin / 60));
  const [showInPrint, setShow] = useState(t?.showInPrint ?? true);
  const [allowed, setAllowed] = useState<string[]>(t?.allowedPlatoons ?? []);
  const [senior, setSenior] = useState(str(t?.seniorCommanders ?? 0));
  const [rotation, setRotation] = useState<string[]>(t?.platoonRotation ?? []);
  const [sameCrew, setSameCrew] = useState(t?.sameCrewAllDay ?? false);
  const [organic, setOrganic] = useState(!t?.mixedPlatoons);
  const [weight, setWeight] = useState(str(t?.difficultyWeight ?? 1));
  const [light, setLight] = useState(t?.light ?? false);
  const [noDailyLimit, setNoDailyLimit] = useState(t?.noDailyLimit ?? false);
  const [noRestAround, setNoRestAround] = useState(t?.noRestAround ?? false);
  const [splittable, setSplittable] = useState(t?.splittable ?? false);
  const [concurrent, setConcurrent] = useState(t?.concurrent ?? false);
  const [outsidePost, setOutsidePost] = useState(t?.outsidePost ?? false);
  const [canBeShort, setCanBeShort] = useState(t?.canBeShort ?? false);
  const [disabled, setDisabled] = useState(t?.disabled ?? false);
  const [tried, setTried] = useState(false);

  const nSoldiers = num(soldiers);
  const nCmd = num(commanders);
  const nDrv = num(drivers);
  const parsedQuals = parseQuals(quals);
  const qualCount = (parsedQuals ?? []).reduce((a, q) => a + q.count, 0);
  const errors: Record<string, string | undefined> = {
    name: !name.trim() ? 'חובה' : isTaskNameTaken(data, name, t?.id) ? 'כבר יש משימה בשם הזה' : undefined,
    hours: !(num(hours) > 0 && num(hours) <= 24) ? 'בין 0 ל-24 שעות' : undefined,
    start: !isValidClock(start) ? 'שעה בפורמט HH:mm' : undefined,
    window: windowOn && (!isValidClock(winFrom) || !isValidClock(winTo)) ? 'שעות בפורמט HH:mm' : undefined,
    soldiers: !(Number.isInteger(nSoldiers) && nSoldiers >= 1) ? 'מספר שלם, לפחות 1' : undefined,
    commanders: !(Number.isInteger(nCmd) && nCmd >= 0) ? 'מספר שלם' : undefined,
    senior: !(Number.isInteger(num(senior)) && num(senior) >= 0 && num(senior) <= nCmd) ? 'מספר שלם, עד מספר המפקדים' : undefined,
    drivers: !(Number.isInteger(nDrv) && nDrv >= 0) ? 'מספר שלם' : undefined,
    quals: parsedQuals === null ? 'פורמט: חובש:1, קשר:1 22:00-06:00 (השעות לא חובה)' : undefined,
    sum: nCmd + nDrv + qualCount > nSoldiers ? 'מפקדים + נהגים + הכשרות לא יכולים לעבור את מספר החיילים' : undefined,
    rest: rest.trim() && !(num(rest) >= 0) ? 'מספר שעות' : undefined,
    weight: !(num(weight) >= 0) ? 'מספר, 0 ומעלה' : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);
  const e = (k: string) => (tried ? errors[k] : undefined);

  const save = () => {
    setTried(true);
    if (invalid) return;
    const task: Task = {
      id: t?.id ?? newId('task'),
      name: name.trim(),
      color: t?.color,
      shiftDurationMin: Math.round(num(hours) * 60),
      firstShiftStart: start.trim(),
      activeWindow: windowOn ? { from: winFrom.trim(), to: winTo.trim() } : undefined,
      activeDays: days.length ? [...days].sort() : undefined,
      requiredSoldiers: nSoldiers,
      requiredCommanders: nCmd,
      minCommanderLevel: nCmd > 0 && minLevel === 2 ? 2 : undefined,
      seniorCommanders: nCmd > 0 && minLevel === 1 && num(senior) > 0 ? num(senior) : undefined,
      platoonRotation: rotation.length ? rotation : undefined,
      requiredDrivers: nDrv,
      requiredQualifications: parsedQuals?.length ? parsedQuals : undefined,
      restAfterMin: rest.trim() ? Math.round(num(rest) * 60) : undefined,
      showInPrint,
      allowedPlatoons: allowed.length ? allowed : undefined,
      sameCrewAllDay: sameCrew || undefined,
      mixedPlatoons: organic ? undefined : true,
      difficultyWeight: num(weight),
      light: light || undefined,
      noDailyLimit: noDailyLimit || undefined,
      noRestAround: noRestAround || undefined,
      splittable: splittable || undefined,
      concurrent: concurrent || undefined,
      outsidePost: outsidePost || undefined,
      canBeShort: canBeShort || undefined,
      order: t?.order ?? 0,
      disabled: disabled || undefined,
    };
    update((d) => upsertTask(d, task));
    router.back();
  };

  const remove = async () => {
    if (!t) return;
    if (!(await confirm('למחוק את המשימה?', 'אם כבר יש לה משמרות בשבצ״ק, היא תושבת במקום להימחק.'))) return;
    update((d) => removeTask(d, t.id));
    router.back();
  };

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg }}>
      <Field label="שם המשימה" value={name} onChangeText={setName} error={e('name')} />
      <Title>משמרות</Title>
      <Row gap={space.sm}>
        <View style={{ flex: 1 }}>
          <Field label="אורך משמרת (שעות)" value={hours} onChangeText={setHours} keyboardType="numeric" error={e('hours')} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="תחילת משמרת ראשונה" value={start} onChangeText={setStart} placeholder="06:00" error={e('start')} />
        </View>
      </Row>
      <SwitchRow label="פעילה רק בחלק מהיום" value={windowOn} onChange={setWindowOn} />
      {windowOn ? (
        <Row gap={space.sm}>
          <View style={{ flex: 1 }}>
            <Field label="משעה" value={winFrom} onChangeText={setWinFrom} error={e('window')} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="עד שעה" value={winTo} onChangeText={setWinTo} />
          </View>
        </Row>
      ) : null}
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>ימים (ריק = כל יום)</Text>
      <Row style={{ flexWrap: 'wrap', marginBottom: space.md }} gap={6}>
        {DAYS.map((d, i) => (
          <Chip key={d} label={d} selected={days.includes(i)} onPress={() => setDays((x) => toggle(x, i))} />
        ))}
      </Row>
      <SwitchRow label="שיבוץ אורגני" value={organic} onChange={setOrganic} hint="כל המשמרת מאותה מחלקה (נהגים לא נספרים). אם אין מספיק חיילים פנויים במחלקה אחת, המקום נשאר ריק עם הסבר" />
      <SwitchRow label="אותו צוות לכל היום" value={sameCrew} onChange={setSameCrew} hint="כמו כרמל רכוב: בלי מנוחה בין המשמרות של אותו יום. אם אין צוות שיכול להחזיק את כל היום, כל משמרת מקבלת צוות משלה" />

      <Title>כוח אדם</Title>
      <Row gap={space.sm}>
        <View style={{ flex: 1 }}>
          <Field label="חיילים (כולל מפקדים)" value={soldiers} onChangeText={setSoldiers} keyboardType="numeric" error={e('soldiers')} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="מתוכם מפקדים" value={commanders} onChangeText={setCommanders} keyboardType="numeric" error={e('commanders')} />
        </View>
      </Row>
      {nCmd > 0 ? (
        <Choice<1 | 2> label="טיב מפקד" options={[{ value: 1, label: 'מפקד ומעלה' }, { value: 2, label: 'קצין/סמל' }]} value={minLevel} onChange={setMinLevel} />
      ) : null}
      {nCmd > 1 && minLevel === 1 ? (
        <Field label="מתוך המפקדים, כמה חייבים להיות קצין/סמל" value={senior} onChangeText={setSenior} keyboardType="numeric" error={e('senior')} />
      ) : null}
      <Field label="נהגים" value={drivers} onChangeText={setDrivers} keyboardType="numeric" error={e('drivers')} />
      <Field label="הכשרות נדרשות" value={quals} onChangeText={setQuals} placeholder="חובש:1, קשר:1 22:00-06:00" error={e('quals') ?? e('sum')} />
      <Muted style={{ fontSize: 12, marginTop: -4 }}>עם שעות: רק משמרות שמתחילות בשעות האלה צריכות את ההכשרה (למשל חובש בלילה).</Muted>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>מחלקות מותרות (ריק = כולן)</Text>
      <Row style={{ flexWrap: 'wrap', marginBottom: space.md }} gap={6}>
        {data.platoons.map((p) => (
          <Chip key={p.id} label={p.name} selected={allowed.includes(p.id)} onPress={() => setAllowed((x) => toggle(x, p.id))} />
        ))}
      </Row>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>סבב מחלקות: כל יום מחלקה אחרת, לפי סדר הלחיצה (ריק = בלי סבב)</Text>
      <Row style={{ flexWrap: 'wrap', marginBottom: 4 }} gap={6}>
        {data.platoons.map((p) => {
          const i = rotation.indexOf(p.id);
          return <Chip key={p.id} label={i >= 0 ? `${i + 1}. ${p.name}` : p.name} selected={i >= 0} onPress={() => setRotation((x) => (x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id]))} />;
        })}
      </Row>
      <Muted style={{ fontSize: 12, marginBottom: space.md }}>כמו כרמל רכוב: הסבב ממשיך מהמחלקה שהחזיקה אחרונה. מחלקה בלי צוות מלא בבסיס מעבירה את התור לבאה, ונרשמת הערה.</Muted>

      <Title>מנוחה והוגנות</Title>
      <Field
        label={`מנוחה מינימלית אחרי (שעות, ריק = ${data.settings.defaultMinRestMin / 60})`}
        value={rest}
        onChangeText={setRest}
        keyboardType="numeric"
        error={e('rest')}
      />
      <Field label="משקל קושי (0 = לא נספר, 1 = רגיל, 1.5 = קשה)" value={weight} onChangeText={setWeight} keyboardType="numeric" error={e('weight')} />
      <SwitchRow label="אפשר לחסר חייל באישור" value={canBeShort} onChange={setCanBeShort} hint="כמו כרמל רכוב או תורן מפל״ג: כשאין מספיק חיילים, משימות בלי הסימון (תאנה, סיור, עמדות) מתמלאות קודם" />
      <SwitchRow label="משימה קלה" value={light} onChange={setLight} hint="בין שתי משימות קלות אין מנוחה מינימלית (אילוץ מנוחה אישי של חייל עדיין נשמר)" />
      <SwitchRow label="בלי מנוחה לפני ואחרי" value={noRestAround} onChange={setNoRestAround} hint="כמו כרמל מוצב: אפשר לעלות אליה מיד אחרי כל משימה, גם באמצע מנוחה, ולרדת ממנה ישר למשימה. השעות בה נחשבות מנוחה" />
      <SwitchRow label="לא נספרת בשעות היומיות" value={noDailyLimit} onChange={setNoDailyLimit} hint="השעות שלה לא נספרות במגבלת השעות ביום, בלי הערה ובלי פיצוי למחרת" />
      <SwitchRow label="מותר לפצל משמרת" value={splittable} onChange={setSplittable} hint="אם אין מי שיחזיק את כל המשמרת, היא מתחלקת בין שני חיילים עם החלפה באמצע" />
      <SwitchRow label="אפשר במקביל למשימות אחרות" value={concurrent} onChange={setConcurrent} hint="כמו ק מוצב: מי שמחזיק אותה יכול באותו זמן להיות במשימה אחרת בתוך המוצב, בלי מנוחה ביניהן" />
      <SwitchRow label="מחוץ למוצב" value={outsidePost} onChange={setOutsidePost} hint="כמו סיור או כרמל רכוב: מי שמחזיק משימה שמסומנת ״אפשר במקביל״ לא יכול להיות בה באותו זמן" />

      <Title>תצוגה</Title>
      <SwitchRow label="להציג בשבצ״ק המודפס" value={showInPrint} onChange={setShow} />
      <SwitchRow label="מושבתת זמנית" value={disabled} onChange={setDisabled} hint="לא נוצרות משמרות עד שמפעילים שוב" />

      {tried && invalid ? <Muted style={{ color: colors.danger, marginBottom: space.sm }}>יש שדות לא תקינים</Muted> : null}
      <Row>
        <Button title="שמירה" onPress={save} style={{ flex: 1 }} />
        <Button title="ביטול" kind="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
      </Row>
      {t ? <Button title="מחיקה" kind="ghost" onPress={remove} style={{ marginTop: space.md }} /> : null}
    </ScrollView>
  );
}
