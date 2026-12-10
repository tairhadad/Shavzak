import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, SectionList, TextInput, View } from 'react-native';
import { useData } from '@/data/store';
import { fullName, LEVEL_LABELS, platoonColor } from '@/ui/format';
import { Badge, Button, Empty, Muted, Row, Text } from '@/ui/kit';
import { colors, radius, space } from '@/ui/theme';

export default function SoldiersScreen() {
  const data = useData();
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const sections = useMemo(() => {
    const needle = q.trim();
    return data.platoons
      .map((p) => ({
        platoon: p,
        data: data.soldiers
          .filter((s) => s.platoonId === p.id && (showInactive || s.active) && (!needle || fullName(s).includes(needle)))
          .sort((a, b) => fullName(a).localeCompare(fullName(b), 'he')),
      }))
      .filter((s) => s.data.length);
  }, [data.platoons, data.soldiers, q, showInactive]);

  if (!data.soldiers.length) {
    return (
      <Empty title="אין עדיין חיילים" hint="אפשר לייבא את קובץ השבצ״ק הקיים או להוסיף חיילים ידנית.">
        <Button title="ייבוא מהאקסל" onPress={() => router.push('/import')} />
        <Button title="הוספת חייל" kind="secondary" onPress={() => router.push('/soldier/new')} />
      </Empty>
    );
  }

  const inactive = data.soldiers.filter((s) => !s.active).length;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: space.md, gap: space.sm }}>
        <Row>
          <Button title="הוספת חייל" onPress={() => router.push('/soldier/new')} style={{ flex: 1 }} />
          <Button title="ייבוא מהאקסל" kind="secondary" onPress={() => router.push('/import')} style={{ flex: 1 }} />
        </Row>
        <TextInput
          accessibilityLabel="חיפוש חייל"
          placeholder="חיפוש לפי שם"
          placeholderTextColor={colors.faint}
          value={q}
          onChangeText={setQ}
          style={{ backgroundColor: colors.card, borderRadius: radius, borderWidth: 1, borderColor: colors.border, padding: 10, textAlign: 'right' }}
        />
        {inactive ? (
          <Pressable onPress={() => setShowInactive((v) => !v)} accessibilityRole="button">
            <Muted style={{ color: colors.primary }}>{showInactive ? 'הסתר לא פעילים' : `הצג גם לא פעילים (${inactive})`}</Muted>
          </Pressable>
        ) : null}
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(s) => s.id}
        contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }}
        renderSectionHeader={({ section }) => (
          <Row style={{ marginTop: space.md, marginBottom: space.xs }}>
            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: platoonColor(data.platoons, section.platoon.id) }} />
            <Text style={{ fontWeight: '700' }}>{section.platoon.name}</Text>
            <Muted>{section.data.length} חיילים</Muted>
            {!(section.platoon.autoAssign ?? section.platoon.countInAvailability) ? <Badge label="שיבוץ ידני בלבד" /> : null}
          </Row>
        )}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/soldier/[id]', params: { id: item.id } })}
            style={({ pressed }) => ({
              backgroundColor: pressed ? colors.disabled : colors.card,
              padding: space.md,
              borderBottomWidth: 1,
              borderColor: colors.border,
            })}
          >
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ color: item.active ? colors.text : colors.faint }}>{fullName(item)}</Text>
              <Row gap={4}>
                {item.commanderLevel > 0 ? <Badge label={LEVEL_LABELS[item.commanderLevel]} tone="primary" /> : null}
                {item.isDriver ? <Badge label={item.reservedForDriving ? "נהג (בנהיגה)" : "נהג"} tone={item.reservedForDriving ? "warn" : "ok"} /> : null}
                {item.qualifications.map((q) => (
                  <Badge key={q} label={q} />
                ))}
                {!item.active ? <Badge label="לא פעיל" /> : null}
              </Row>
            </Row>
          </Pressable>
        )}
      />
    </View>
  );
}
