import { dateFromFileName, resolveHistoryDays, toBase64, type HistoryDay } from '@shavzak/scheduler';
import { useState } from 'react';
import { View } from 'react-native';
import { SCHEDULE_FILE_TYPES, mediaTypeOf, pickFiles, readPicked } from '@/data/files';
import { applyHistoryDay, assignmentsOnDay } from '@/data/ops';
import { useApp, useData, useUpdate } from '@/data/store';
import { cloudConfigured, readScheduleWithAI, useAccount } from '@/sync';
import { dayLabel } from '@/ui/format';
import { Button, Card, Muted, Row, Text, Title } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

type Item =
  | { key: string; name: string; state: 'reading' }
  | { key: string; name: string; state: 'error'; error: string }
  | { key: string; name: string; state: 'ready'; day: HistoryDay; replaces: number };

/**
 * Past schedules (PDF or picture of the printed schedule): the AI reads each file, the app matches the
 * names and tasks, and after the user confirms they are saved as published schedules, so rest, fairness
 * and task variety take them into account.
 */
export function HistoryImportCard() {
  const data = useData();
  const update = useUpdate();
  const unit = useAccount((s) => s.unit);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const connected = cloudConfigured && !!unit;

  const set = (key: string, item: Item) => setItems((xs) => xs.map((x) => (x.key === key ? item : x)));

  const pick = async () => {
    setDone(null);
    const assets = await pickFiles(SCHEDULE_FILE_TYPES, true);
    if (!assets.length) return;
    const fresh: Item[] = assets.map((a, i) => ({ key: `${Date.now()}-${i}`, name: a.name, state: 'reading' }));
    setItems((xs) => [...xs, ...fresh]);
    setBusy(true);
    // one at a time: each file is one AI call
    for (const [i, asset] of assets.entries()) {
      const { key, name } = fresh[i];
      try {
        const mediaType = mediaTypeOf(asset);
        if (!mediaType) throw new Error('אפשר לקרוא רק PDF או תמונה.');
        const bytes = new Uint8Array(await readPicked(asset));
        const d = useApp.getState().data;
        const raw = await readScheduleWithAI(
          { mediaType, data: toBase64(bytes) },
          {
            tasks: d.tasks.map((t) => t.name),
            soldiers: d.soldiers.map((s) => ({ name: `${s.firstName} ${s.lastName}`, platoon: d.platoons.find((p) => p.id === s.platoonId)?.name ?? '' })),
          },
        );
        const r = resolveHistoryDays(raw, d, dateFromFileName(name));
        if (!r.ok) set(key, { key, name, state: 'error', error: r.error });
        // a file with several days (Friday and Saturday side by side) becomes one item per day
        else
          setItems((xs) =>
            xs.flatMap((x): Item[] =>
              x.key === key ? r.days.map((day, j) => ({ key: `${key}-${j}`, name, state: 'ready', day, replaces: assignmentsOnDay(d, day.date) })) : [x],
            ),
          );
      } catch (e) {
        set(key, { key, name, state: 'error', error: e instanceof Error ? e.message : 'הקובץ לא נקרא.' });
      }
    }
    setBusy(false);
  };

  const ready = items.filter((x): x is Extract<Item, { state: 'ready' }> => x.state === 'ready');
  const save = () => {
    const days = [...ready].sort((a, b) => a.day.date.localeCompare(b.day.date));
    update((d) => days.reduce((acc, x) => applyHistoryDay(acc, x.day), d));
    setDone(`נשמרו ${days.length} ימים: ${days.map((x) => dayLabel(x.day.date)).join(', ')}.`);
    setItems((xs) => xs.filter((x) => x.state !== 'ready'));
  };

  const dates = ready.map((x) => x.day.date);
  return (
    <Card style={{ gap: 6 }}>
      <Title>שבצ״קים קודמים (PDF או תמונה)</Title>
      <Muted>
        בוחרים קובץ אחד או כמה, של שבצ״קים שכבר בוצעו. עוזר ה-AI קורא כל קובץ, והאפליקציה מתאימה את השמות והמשימות. אחרי האישור הם נשמרים כשבצ״קים שפורסמו, והמערכת מתחשבת
        בהם במנוחה, בהוגנות ובגיוון המשימות.
      </Muted>
      {!connected ? <Text style={{ color: colors.warn }}>צריך להתחבר לשרת (גלגל השיניים למעלה) כדי שהעוזר יקרא את הקבצים.</Text> : null}
      <Button title="בחירת קבצים" kind={items.length ? 'secondary' : 'primary'} busy={busy} disabled={!connected} onPress={pick} />
      {done ? <Text style={{ color: colors.ok }}>{done}</Text> : null}

      {items.map((x) => (
        <View key={x.key} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm, gap: 2 }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontWeight: '600', flexShrink: 1 }}>{x.state === 'ready' ? dayLabel(x.day.date) : x.name}</Text>
            {x.state !== 'reading' ? <Button small kind="ghost" title="הסרה" onPress={() => setItems((xs) => xs.filter((y) => y.key !== x.key))} /> : null}
          </Row>
          {x.state === 'reading' ? <Muted>קורא…</Muted> : null}
          {x.state === 'error' ? <Text style={{ color: colors.danger }}>{x.error}</Text> : null}
          {x.state === 'ready' ? (
            <>
              <Muted>
                {x.name}: {x.day.shifts.length} משמרות, {x.day.assignments.length} שיבוצים{x.day.missing ? `, ${x.day.missing} ״חסר באישור״` : ''}
              </Muted>
              {x.day.unknownNames.length ? (
                <Text style={{ color: colors.warn }}>
                  שמות שלא זוהו ולא ייכנסו ({x.day.unknownNames.length}): {x.day.unknownNames.join(', ')}
                </Text>
              ) : null}
              {x.day.unknownTasks.length ? <Text style={{ color: colors.warn }}>משימות שלא קיימות באפליקציה: {x.day.unknownTasks.join(', ')}</Text> : null}
              {x.day.warnings.map((w) => (
                <Muted key={w}>• {w}</Muted>
              ))}
              {x.replaces ? <Text style={{ color: colors.warn }}>יחליף {x.replaces} שיבוצים שכבר יש ביום הזה.</Text> : null}
              {dates.indexOf(x.day.date) !== dates.lastIndexOf(x.day.date) ? <Text style={{ color: colors.warn }}>יש עוד קובץ לאותו יום; האחרון ברשימה יישמר.</Text> : null}
            </>
          ) : null}
        </View>
      ))}

      {ready.length ? (
        <Row style={{ marginTop: space.sm }}>
          <Button title={`שמירת ${ready.length} ימים`} onPress={save} disabled={busy} style={{ flex: 1 }} />
          <Button title="ביטול" kind="secondary" disabled={busy} onPress={() => setItems([])} style={{ flex: 1 }} />
        </Row>
      ) : null}
    </Card>
  );
}
