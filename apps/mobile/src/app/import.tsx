import type { WorkbookImport } from '@shavzak/scheduler';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, ScrollView } from 'react-native';
import { parseWorkbook } from '@/data/excel';
import { applyImport } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { Button, Card, Muted, Row, Text, Title } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

async function readPicked(asset: DocumentPicker.DocumentPickerAsset): Promise<ArrayBuffer> {
  if (Platform.OS === 'web' && asset.file) return asset.file.arrayBuffer();
  return new File(asset.uri).arrayBuffer();
}

export default function ImportScreen() {
  const data = useData();
  const update = useUpdate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; imp: WorkbookImport } | null>(null);

  const pick = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({
      type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (res.canceled) return;
    setBusy(true);
    try {
      const asset = res.assets[0];
      const imp = parseWorkbook(await readPicked(asset));
      setPreview({ name: asset.name, imp });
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
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
      <Muted>
        בוחרים את קובץ השבצ״ק הקיים (xlsx). נקראות הלשוניות: חיילים, MissionList, GeneralOptions ו-Control (ממנה נלקחים ערכי ״לא זמין״). הקובץ נקרא רק בטלפון ולא נשלח לשום מקום.
      </Muted>
      <Button title={preview ? 'בחירת קובץ אחר' : 'בחירת קובץ'} kind={preview ? 'secondary' : 'primary'} busy={busy} onPress={pick} />
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      {imp ? (
        <Card>
          <Title>{preview.name}</Title>
          <Text>מחלקות: {imp.platoons.map((p) => p.name).join(', ')}</Text>
          <Text>חיילים: {imp.soldiers.length} (פעילים {imp.soldiers.filter((s) => s.active).length})</Text>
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
            <Button title="ביטול" kind="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : null}
    </ScrollView>
  );
}
