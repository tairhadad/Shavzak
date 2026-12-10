import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import { createElement, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useData } from '@/data/store';
import { loadFontCss } from '@/pdf/font';
import { pdfFileName, renderShavzakHtml, type PrintData } from '@/pdf/render';
import { notify } from '@/ui/confirm';
import { nowMinute, shortDayLabel } from '@/ui/format';
import { Button, Chip, Choice, Muted, Row, SwitchRow, Text } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

type Mode = 'day' | 'range';
/** A4 in points, what expo-print expects */
const A4 = { width: 595, height: 842 };

export default function ExportScreen() {
  const { key } = useLocalSearchParams<{ key?: string }>();
  const data = useData();

  // days that have a stored schedule with at least one assignment
  const records = useMemo(() => Object.values(data.schedules).filter((r) => r.assignments.length), [data.schedules]);
  const days = useMemo(() => [...new Set(records.flatMap((r) => r.period.days))].sort(), [records]);
  const first = (key && data.schedules[key]?.period.days[0]) || days[days.length - 1] || '';

  const [mode, setMode] = useState<Mode>(key && (data.schedules[key]?.period.days.length ?? 0) > 1 ? 'range' : 'day');
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState((key && data.schedules[key]?.period.days.at(-1)) || first);
  const [platoonId, setPlatoonId] = useState<string | undefined>();
  const [markTime, setMarkTime] = useState(true);
  const [withNotes, setWithNotes] = useState(false);
  const [fontCss, setFontCss] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadFontCss().then(setFontCss);
  }, []);

  const selected = mode === 'day' ? days.filter((d) => d === from) : days.filter((d) => d >= from && d <= (to < from ? from : to));
  const drafts = records.filter((r) => r.status !== 'published' && r.period.days.some((d) => selected.includes(d)));

  const html = useMemo(() => {
    if (!selected.length || fontCss === null) return '';
    const input: PrintData = {
      platoons: data.platoons,
      soldiers: data.soldiers,
      tasks: data.tasks,
      settings: data.settings,
      shifts: records.flatMap((r) => r.shifts),
      assignments: records.flatMap((r) => r.assignments),
      notes: records.flatMap((r) => r.notes ?? []),
    };
    return renderShavzakHtml(input, { days: selected, platoonId, printedAt: markTime ? nowMinute() : undefined, withNotes, fontCss });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.join(','), platoonId, markTime, withNotes, fontCss, data, records]);

  if (!days.length) return <Muted style={{ padding: space.lg }}>אין עדיין שבצ״ק עם שיבוצים לייצוא.</Muted>;

  const share = async () => {
    if (!html) return;
    setBusy(true);
    try {
      if (Platform.OS === 'web') {
        await Print.printAsync({ html });
        return;
      }
      const { uri } = await Print.printToFileAsync({ html, ...A4 });
      const named = new File(Paths.cache, pdfFileName(selected[0]));
      if (named.exists) named.delete();
      await new File(uri).move(named);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'שליחת השבצ״ק' });
      } else {
        notify('הקובץ נשמר', named.uri);
      }
    } catch (e) {
      notify('הייצוא נכשל', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const preview = async () => {
    if (html) await Print.printAsync({ html, ...A4 });
  };

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
      <Choice<Mode>
        label="מה לייצא"
        options={[
          { value: 'day', label: 'יום אחד' },
          { value: 'range', label: 'טווח תאריכים' },
        ]}
        value={mode}
        onChange={setMode}
      />
      <DayChips label={mode === 'day' ? 'יום' : 'מיום'} days={days} value={from} onChange={(d) => { setFrom(d); if (to < d) setTo(d); }} />
      {mode === 'range' ? <DayChips label="עד יום" days={days.filter((d) => d >= from)} value={to} onChange={setTo} /> : null}

      <View>
        <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>מחלקה</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Chip label="כל המחלקות" selected={!platoonId} onPress={() => setPlatoonId(undefined)} />
          {data.platoons.map((p) => (
            <Chip key={p.id} label={p.name} selected={platoonId === p.id} onPress={() => setPlatoonId(p.id)} />
          ))}
        </ScrollView>
      </View>

      <SwitchRow label="לסמן לפי השעה עכשיו" hint="משמרת שהסתיימה תוצג כ־״--״ ומשמרת שכבר התחילה כ־״מ HH:mm״" value={markTime} onChange={setMarkTime} />
      <SwitchRow label="לכלול הערות" hint="בלי זה יוצאת רק הטבלה. עם זה, ההערות של המערכת על היום מתווספות מתחת לטבלה" value={withNotes} onChange={setWithNotes} />

      {drafts.length ? <Text style={{ color: colors.warn }}>שימו לב: השבצ״ק של {drafts.map((r) => r.period.days.map(shortDayLabel).join(' + ')).join(', ')} עדיין לא פורסם.</Text> : null}
      <Muted>{selected.length === 1 ? 'עמוד אחד' : `${selected.length} עמודים`} (עמוד לכל יום)</Muted>

      <Row>
        <Button title={Platform.OS === 'web' ? 'הדפסה / שמירה כ-PDF' : 'שיתוף PDF'} onPress={share} busy={busy || fontCss === null} disabled={!html} style={{ flex: 1 }} />
        {Platform.OS !== 'web' ? <Button title="תצוגה מקדימה" kind="secondary" onPress={preview} disabled={!html} style={{ flex: 1 }} /> : null}
      </Row>

      {Platform.OS === 'web' && html
        ? createElement('iframe', {
            title: 'תצוגה מקדימה',
            srcDoc: html,
            style: { width: '100%', height: 900, border: `1px solid ${colors.border}`, background: '#fff', borderRadius: 8 },
          })
        : null}
    </ScrollView>
  );
}

function DayChips({ label, days, value, onChange }: { label: string; days: string[]; value: string; onChange: (d: string) => void }) {
  return (
    <View>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {days.map((d) => (
          <Chip key={d} label={shortDayLabel(d)} selected={d === value} onPress={() => onChange(d)} />
        ))}
      </ScrollView>
    </View>
  );
}
