import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Switch,
  Text as RNText,
  TextInput,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { colors, radius, space } from './theme';

/** Hebrew text, right-aligned. */
export function Text({ style, ...p }: TextProps) {
  return <RNText {...p} style={[{ color: colors.text, fontSize: 15, textAlign: 'right', writingDirection: 'rtl' }, style]} />;
}

export function Title({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[{ fontSize: 18, fontWeight: '700', marginBottom: space.sm }, style]}>{children}</Text>;
}

export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[{ color: colors.muted, fontSize: 13 }, style]}>{children}</Text>;
}

export function Row({ children, style, gap = space.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ backgroundColor: colors.card, borderRadius: radius, padding: space.md, borderWidth: 1, borderColor: colors.border }, style]}>
      {children}
    </View>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  small,
  style,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  busy?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const bg = { primary: colors.primary, secondary: colors.card, danger: colors.danger, ghost: 'transparent' }[kind];
  const fg = { primary: colors.primaryText, secondary: colors.primary, danger: '#fff', ghost: colors.primary }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        {
          backgroundColor: bg,
          borderRadius: radius,
          paddingVertical: small ? 6 : 10,
          paddingHorizontal: small ? 10 : 16,
          borderWidth: kind === 'secondary' ? 1 : 0,
          borderColor: colors.primary,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: small ? 32 : 44,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <RNText style={{ color: fg, fontWeight: '600', fontSize: small ? 13 : 15 }}>{title}</RNText>}
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  error,
  multiline,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'phone-pad' | 'email-address' | 'number-pad';
  error?: string;
  multiline?: boolean;
}) {
  const ltr = keyboardType === 'email-address' || keyboardType === 'number-pad';
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        keyboardType={keyboardType}
        autoCapitalize={ltr ? 'none' : undefined}
        autoCorrect={ltr ? false : undefined}
        multiline={multiline}
        style={{
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.border,
          borderRadius: radius,
          paddingHorizontal: space.md,
          paddingVertical: 10,
          backgroundColor: colors.card,
          fontSize: 15,
          color: colors.text,
          textAlign: ltr ? 'left' : 'right',
          writingDirection: ltr ? 'ltr' : 'rtl',
        }}
      />
      {error ? <Text style={{ color: colors.danger, fontSize: 12, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}

export function SwitchRow({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginBottom: space.md }}>
      <View style={{ flex: 1 }}>
        <Text>{label}</Text>
        {hint ? <Muted>{hint}</Muted> : null}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </Row>
  );
}

/** Single choice from a short list. */
export function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label?: string;
  options: { value: T; label: string }[];
  value: T | undefined;
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ marginBottom: space.md }}>
      {label ? <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 4 }}>{label}</Text> : null}
      <Row style={{ flexWrap: 'wrap' }} gap={6}>
        {options.map((o) => (
          <Chip key={String(o.value)} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />
        ))}
      </Row>
    </View>
  );
}

export function Chip({ label, selected, onPress, color }: { label: string; selected?: boolean; onPress?: () => void; color?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.primary : color ?? colors.card,
      }}
    >
      <RNText style={{ color: selected ? '#fff' : colors.text, fontSize: 13 }}>{label}</RNText>
    </Pressable>
  );
}

export function Badge({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'danger' | 'warn' | 'ok' | 'primary' }) {
  const map = {
    muted: [colors.disabled, colors.muted],
    danger: [colors.dangerBg, colors.danger],
    warn: [colors.warnBg, colors.warn],
    ok: [colors.okBg, colors.ok],
    primary: ['#e3ecfa', colors.primary],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
      <RNText style={{ color: fg, fontSize: 11, fontWeight: '600' }}>{label}</RNText>
    </View>
  );
}

export function Empty({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', padding: space.xl, gap: space.md }}>
      <Text style={{ fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{title}</Text>
      {hint ? <Muted style={{ textAlign: 'center' }}>{hint}</Muted> : null}
      {children}
    </View>
  );
}
