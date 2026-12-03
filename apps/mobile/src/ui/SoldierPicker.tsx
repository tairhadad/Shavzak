import { normalizeHe, type Platoon, type Soldier } from '@shavzak/scheduler';
import { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { fullName, platoonColor } from './format';
import { Muted, Row, Text } from './kit';
import { colors, radius, space } from './theme';

/** Pick one soldier from a searchable list (names are never typed into the data). */
export function SoldierPicker({
  label,
  soldiers,
  platoons,
  value,
  onChange,
  exclude,
}: {
  label: string;
  soldiers: Soldier[];
  platoons: Platoon[];
  value?: string;
  onChange: (id: string) => void;
  exclude?: string;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(!value);
  const selected = soldiers.find((s) => s.id === value);
  const list = useMemo(() => {
    const needle = normalizeHe(q);
    return soldiers
      .filter((s) => s.active && s.id !== exclude && (!needle || normalizeHe(fullName(s)).includes(needle)))
      .sort((a, b) => fullName(a).localeCompare(fullName(b), 'he'))
      .slice(0, 8);
  }, [soldiers, q, exclude]);
  const platoonName = (id: string) => platoons.find((p) => p.id === id)?.name ?? '';

  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{label}</Text>
      {selected && !open ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${fullName(selected)}, לשינוי`} onPress={() => setOpen(true)}>
          <Row style={{ backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius, padding: space.sm, justifyContent: 'space-between' }}>
            <Row gap={6}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: platoonColor(platoons, selected.platoonId) }} />
              <Text>{fullName(selected)}</Text>
              <Muted>{platoonName(selected.platoonId)}</Muted>
            </Row>
            <Muted style={{ color: colors.primary }}>שינוי</Muted>
          </Row>
        </Pressable>
      ) : (
        <View style={{ gap: 4 }}>
          <TextInput
            accessibilityLabel={`חיפוש ${label}`}
            placeholder="חיפוש לפי שם"
            placeholderTextColor={colors.faint}
            value={q}
            onChangeText={setQ}
            style={{ backgroundColor: colors.card, borderRadius: radius, borderWidth: 1, borderColor: colors.border, padding: 10, textAlign: 'right' }}
          />
          {list.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => {
                onChange(s.id);
                setOpen(false);
                setQ('');
              }}
              style={({ pressed }) => ({ padding: space.sm, borderRadius: 8, backgroundColor: pressed || s.id === value ? colors.disabled : 'transparent' })}
            >
              <Row gap={6}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: platoonColor(platoons, s.platoonId) }} />
                <Text>{fullName(s)}</Text>
                <Muted>{platoonName(s.platoonId)}</Muted>
              </Row>
            </Pressable>
          ))}
          {!list.length ? <Muted>לא נמצאו חיילים</Muted> : null}
        </View>
      )}
    </View>
  );
}
