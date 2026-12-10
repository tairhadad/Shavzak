import type { CommanderLevel, Soldier } from '@shavzak/scheduler';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { addPlatoon, newId, removeSoldier, upsertSoldier } from '@/data/ops';
import { useData, useUpdate } from '@/data/store';
import { confirm } from '@/ui/confirm';
import { LEVEL_LABELS } from '@/ui/format';
import { Button, Choice, Field, Row, SwitchRow } from '@/ui/kit';
import { space } from '@/ui/theme';

export default function SoldierForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useData();
  const update = useUpdate();
  const existing = data.soldiers.find((s) => s.id === id);

  const [firstName, setFirst] = useState(existing?.firstName ?? '');
  const [lastName, setLast] = useState(existing?.lastName ?? '');
  const [platoonId, setPlatoon] = useState(existing?.platoonId ?? data.platoons[0]?.id ?? '');
  const [newPlatoon, setNewPlatoon] = useState('');
  const [level, setLevel] = useState<CommanderLevel>(existing?.commanderLevel ?? 0);
  const [isDriver, setDriver] = useState(existing?.isDriver ?? false);
  const [reserved, setReserved] = useState(existing?.reservedForDriving ?? false);
  const [active, setActive] = useState(existing?.active ?? true);
  const [tags, setTags] = useState(existing?.qualifications.join(', ') ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [tried, setTried] = useState(false);

  const needPlatoon = !platoonId && !newPlatoon.trim();
  const invalid = !firstName.trim() || needPlatoon;

  const save = () => {
    setTried(true);
    if (invalid) return;
    update((d) => {
      let next = d;
      let pid = platoonId;
      if (newPlatoon.trim()) {
        const r = addPlatoon(next, newPlatoon);
        next = r.data;
        pid = r.platoon.id;
      }
      const s: Soldier = {
        id: existing?.id ?? newId('s'),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        platoonId: pid,
        commanderLevel: level,
        isDriver,
        reservedForDriving: isDriver && reserved ? true : undefined,
        qualifications: tags.split(/[,،]/).map((t) => t.trim()).filter(Boolean),
        active,
        phone: phone.trim() || undefined,
      };
      return upsertSoldier(next, s);
    });
    router.back();
  };

  const remove = async () => {
    if (!existing) return;
    const ok = await confirm('למחוק את החייל?', 'אם הוא כבר שובץ בעבר, הוא יסומן כלא פעיל כדי לשמור על ההיסטוריה.');
    if (!ok) return;
    update((d) => removeSoldier(d, existing.id));
    router.back();
  };

  return (
    <ScrollView contentContainerStyle={{ padding: space.lg }}>
      <Field label="שם פרטי" value={firstName} onChangeText={setFirst} error={tried && !firstName.trim() ? 'חובה' : undefined} />
      <Field label="שם משפחה" value={lastName} onChangeText={setLast} />
      <Choice
        label="מחלקה"
        options={data.platoons.map((p) => ({ value: p.id, label: p.name }))}
        value={newPlatoon.trim() ? undefined : platoonId}
        onChange={(v) => {
          setPlatoon(v);
          setNewPlatoon('');
        }}
      />
      <Field label="או מחלקה חדשה" value={newPlatoon} onChangeText={setNewPlatoon} placeholder="למשל מ-3" error={tried && needPlatoon ? 'יש לבחור מחלקה' : undefined} />
      <Choice<CommanderLevel>
        label="רמת פיקוד"
        options={[0, 1, 2].map((v) => ({ value: v as CommanderLevel, label: LEVEL_LABELS[v] }))}
        value={level}
        onChange={setLevel}
      />
      <SwitchRow label="נהג" value={isDriver} onChange={setDriver} />
      {isDriver ? (
        <SwitchRow
          label="שמור לנהיגה"
          value={reserved}
          onChange={setReserved}
          hint="כשהוא בנהיגה: השיבוץ האוטומטי לא ישבץ אותו לשום משימה. אפשר עדיין לשבץ אותו ידנית. מכבים כשהוא פנוי"
        />
      ) : null}
      <SwitchRow label="פעיל" value={active} onChange={setActive} hint="חייל לא פעיל לא משובץ ולא מופיע ברשימות" />
      <Field label="הכשרות (מופרדות בפסיק)" value={tags} onChangeText={setTags} placeholder="חובש, קשר" />
      <Field label="טלפון (לא חובה)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      <Row style={{ marginTop: space.md }}>
        <Button title="שמירה" onPress={save} style={{ flex: 1 }} />
        <Button title="ביטול" kind="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
      </Row>
      {existing ? <Button title="מחיקה" kind="ghost" onPress={remove} style={{ marginTop: space.md }} /> : null}
    </ScrollView>
  );
}

