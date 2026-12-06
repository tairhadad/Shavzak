import type { PresenceImport, WorkbookImport } from '@shavzak/scheduler';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { parsePresence, parseWorkbook } from '@/data/excel';
import { XLSX_TYPES, pickFiles, readPicked } from '@/data/files';
import { applyImport, applyPresence } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { HistoryImportCard } from '@/ui/HistoryImportCard';
import { confirm } from '@/ui/confirm';
import { fullName, shortDayLabel } from '@/ui/format';
import { Button, Card, Muted, Row, Text, Title } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

const pickOne = async (types: string[]) => (await pickFiles(types))[0] ?? null;

/** Import screen: the original workbook, the presence report, and past schedules. */
export default function ImportScreen() {
  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xl }}>
      <Muted>הקבצים נקראים בטלפון. רק שבצ״קים קודמים נשלחים לעוזר ה-AI כדי שיקרא אותם.</Muted>
      <PresenceCard />
      <HistoryImportCard />
      <WorkbookCard />
    </ScrollView>
  );
}

function PresenceCard() {
  const data = useData();
  const update = useUpdate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; imp: PresenceImport } | null>(null);

  const pick = async () => {
    setError(null);
    setDone(null);
    const asset = await pickOne(XLSX_TYPES);
    if (!asset) return;
    setBusy(true);
    try {
      setPreview({ name: asset.name, imp: parsePresence(await readPicked(asset), data) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'הקובץ לא נקרא');
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (!preview) return;
    update((d) => applyPresence(d, preview.imp));
    setDone(`יובא: ${preview.imp.rows.length} חיילים, ${shortDayLabel(preview.imp.from)} עד ${shortDayLabel(preview.imp.to)}. אפשר לערוך במסך ״מי בבית״.`);
    setPreview(null);
  };

  const imp = preview?.imp;
  const fuzzy = imp?.rows.filter((r) => r.status === 'fuzzy') ?? [];
  return (
    <Card style={{ gap: 6 }}>
      <Title>דוח נוכחות (מי במוצב)</Title>
      <Muted>
        קובץ אקסל עם שורה לכל חייל ועמודה לכל תאריך. 1 = במוצב, א = בבית, יוצא = זמין עד {data.settings.leaveTime}, חוזר = זמין מ-{data.settings.returnTime}. כל קוד
        אחר = לא במוצב. מספר אישי וטלפון לא נקראים.
      </Muted>
      <Button title={preview ? 'בחירת קובץ אחר' : 'בחירת דוח'} kind={preview ? 'secondary' : 'primary'} busy={busy} onPress={pick} />
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      {done ? <Text style={{ color: colors.ok }}>{done}</Text> : null}
      {imp ? (
        <>
          <Text style={{ fontWeight: '600', marginTop: space.sm }}>{preview.name}</Text>
          <Text>
            תאריכים: {shortDayLabel(imp.from)} עד {shortDayLabel(imp.to)}
          </Text>
          <Text>חיילים בדוח: {imp.rows.length}</Text>
          <Text>רישומים של ״לא במוצב״: {imp.availability.length}</Text>
          {imp.newSoldiers.length ? (
            <Text>
              חיילים חדשים שיתווספו ({imp.newSoldiers.length}): {imp.newSoldiers.map(fullName).join(', ')}
            </Text>
          ) : null}
          {fuzzy.length ? (
            <Text style={{ color: colors.warn }}>
              זוהו לפי שם דומה: {fuzzy.map((r) => `${r.name} ← ${r.appName}`).join(', ')}
            </Text>
          ) : null}
          {imp.updatedSoldiers.length ? <Text>יסומנו כחובשים/נהגים: {imp.updatedSoldiers.map(fullName).join(', ')}</Text> : null}
          {imp.notInReport.length ? (
            <Muted>
              לא מופיעים בדוח (לא משתנים): {imp.notInReport.map(fullName).join(', ')}
            </Muted>
          ) : null}
          {imp.warnings.map((w) => (
            <Muted key={w}>• {w}</Muted>
          ))}
          <Muted>ייבוא חוזר מחליף את מה שיובא קודם מדוח בתאריכים האלה. מה שהוזן ידנית נשאר.</Muted>
          <Row style={{ marginTop: space.sm }}>
            <Button title="ייבוא" onPress={apply} style={{ flex: 1 }} />
            <Button title="ביטול" kind="secondary" onPress={() => setPreview(null)} style={{ flex: 1 }} />
          </Row>
        </>
      ) : null}
    </Card>
  );
}

function WorkbookCard() {
  const data = useData();
  const update = useUpdate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; imp: WorkbookImport } | null>(null);

  const pick = async () => {
    setError(null);
    const asset = await pickOne(XLSX_TYPES);
    if (!asset) return;
    setBusy(true);
    try {
      setPreview({ name: asset.name, imp: parseWorkbook(await readPicked(asset)) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'הקובץ לא נקרא');
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!preview) return;
    const hasData = data.soldiers.length || data.tasks.length || Object.keys(data.schedules).length;
    if (hasData && !(await confirm('להחליף את כל הנתונים?', 'החיילים, המשימות, מי בבית והשבצ״קים הקיימים יוחלפו בנתונים מהקובץ.', 'החלפה'))) return;
    update((d) => applyImport(d, preview.imp));
    router.back();
  };

  const imp = preview?.imp;
  return (
    <Card style={{ gap: 6 }}>
      <Title>קובץ השבצ״ק המקורי (התחלה מאפס)</Title>
      <Muted>הקובץ עם הלשוניות חיילים, MissionList, GeneralOptions ו-Control. מחליף את כל הנתונים באפליקציה.</Muted>
      <Button title={preview ? 'בחירת קובץ אחר' : 'בחירת קובץ'} kind="secondary" busy={busy} onPress={pick} />
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      {imp ? (
        <>
          <Text style={{ fontWeight: '600', marginTop: space.sm }}>{preview.name}</Text>
          <Text>מחלקות: {imp.platoons.map((p) => p.name).join(', ')}</Text>
          <Text>
            חיילים: {imp.soldiers.length} (פעילים {imp.soldiers.filter((s) => s.active).length})
          </Text>
          <Text>משימות: {imp.tasks.length}</Text>
          <Text>רישומי ״לא זמין״: {imp.availability.length}</Text>
          {imp.warnings.length ? (
            <>
              <Text style={{ marginTop: space.sm, fontWeight: '600', color: colors.warn }}>הערות ({imp.warnings.length})</Text>
              {imp.warnings.slice(0, 10).map((w) => (
                <Muted key={w}>• {w}</Muted>
              ))}
            </>
          ) : null}
          <Row style={{ marginTop: space.md }}>
            <Button title="ייבוא" onPress={apply} style={{ flex: 1 }} />
            <Button title="ביטול" kind="secondary" onPress={() => setPreview(null)} style={{ flex: 1 }} />
          </Row>
        </>
      ) : null}
    </Card>
  );
}
