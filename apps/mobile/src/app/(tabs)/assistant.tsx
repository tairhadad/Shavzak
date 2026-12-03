import Ionicons from '@expo/vector-icons/Ionicons';
import {
  buildAssistantContext,
  dateOf,
  interpretReply,
  nextPublicationPeriod,
  shiftLabel,
  type AssistantMessage,
  type Resolution,
} from '@shavzak/scheduler';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native';
import { assistantBackend, devToolCall } from '@/data/assistant';
import { useDrafts } from '@/data/drafts';
import { applyResolvedAction, diffAssignments, resolveDataFor, runSolve } from '@/data/ops';
import { useApp, useData, useUpdate } from '@/data/store';
import { cloudConfigured, useAccount } from '@/sync';
import { fullName, nowMinute, shortDayLabel, todayStr } from '@/ui/format';
import { Button, Chip, Muted, Row, Text } from '@/ui/kit';
import { colors, radius, space } from '@/ui/theme';

type ItemState = 'pending' | 'applied' | 'cancelled';
type Msg =
  | { id: number; role: 'user'; text: string }
  | { id: number; role: 'assistant'; items: Array<{ res: Resolution; state: ItemState }>; request: string; resolved?: string }
  | { id: number; role: 'system'; text: string; tone?: 'error' | 'ok' };

const EXAMPLES = [
  'שמעון לא יכול לעלות ש.ג. בין 2 ל-6',
  'דניאל כץ יוצא הביתה בחמישי וחוזר בראשון',
  'אל תשים את רועי ואופק באותה משמרת',
  'מפקדים לא עושים תורן מטבח',
  'מי פנוי מחר ב-10:00?',
];

let nextId = 1;

export default function AssistantScreen() {
  const data = useData();
  const update = useUpdate();
  const setDraft = useDrafts((s) => s.setConstraint);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const devMode = typeof __DEV__ !== 'undefined' && __DEV__;
  // re-render when the device signs in to a unit (assistantBackend.available reads the account store)
  const connected = useAccount((s) => !!s.unit) && assistantBackend.available;

  const push = (m: Msg) => {
    setMsgs((x) => [...x, m]);
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  };

  const history = (): AssistantMessage[] =>
    msgs.flatMap((m): AssistantMessage[] => {
      if (m.role === 'user') return [{ role: 'user', text: m.text }];
      if (m.role === 'assistant') return [{ role: 'assistant', text: m.items.map(({ res }) => describe(res)).join('\n') }];
      return [];
    });

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setInput('');
    push({ id: nextId++, role: 'user', text });
    setBusy(true);
    try {
      const current = useApp.getState().data;
      const reply =
        devToolCall(text) ??
        (await assistantBackend.send({
          messages: [...history(), { role: 'user', text }],
          context: buildAssistantContext(current, nowMinute(), Object.values(current.schedules).flatMap((r) => r.period.days)),
        }));
      const items = interpretReply(reply, resolveDataFor(current), nowMinute()).map((res) => ({ res, state: 'pending' as ItemState }));
      push({ id: nextId++, role: 'assistant', items, request: text });
    } catch (e) {
      push({ id: nextId++, role: 'system', text: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const setItem = (msgId: number, idx: number, state: ItemState) =>
    setMsgs((x) => x.map((m) => (m.id === msgId && m.role === 'assistant' ? { ...m, items: m.items.map((it, i) => (i === idx ? { ...it, state } : it)) } : m)));

  const approve = (m: Extract<Msg, { role: 'assistant' }>, idx: number) => {
    const res = m.items[idx].res;
    if (res.kind !== 'action') return;
    update((d) => applyResolvedAction(d, res.action, m.request));
    setItem(m.id, idx, 'applied');
  };

  const edit = (m: Extract<Msg, { role: 'assistant' }>, idx: number) => {
    const res = m.items[idx].res;
    if (res.kind !== 'action') return;
    if (res.action.kind === 'add_constraint') {
      setDraft({ ...res.action.constraint, originalText: res.action.constraint.originalText ?? m.request });
      router.push('/constraint/new');
    } else if (res.action.kind === 'set_availability') {
      const first = res.action.items[0];
      router.push({ pathname: '/leave', params: { ids: res.action.items.map((a) => a.soldierId).join(','), day: dateOf(first.from) } });
    }
    setItem(m.id, idx, 'cancelled');
  };

  const resolve = () => {
    const period = nextPublicationPeriod(todayStr(), data.settings);
    const key = period.days.join('+');
    let lines: string[] = [];
    update((d) => {
      const before = d.schedules[key];
      const out = runSolve(d, period).data;
      const shifts = { shifts: out.schedules[key].shifts, tasks: out.tasks };
      const diff = diffAssignments(before, out.schedules[key]);
      lines = diff.slice(0, 12).map((x) => {
        const s = out.soldiers.find((y) => y.id === x.soldierId);
        const fromTxt = x.removed.map((r) => shiftLabel(shifts, r.id)).join(', ') || 'לא היה משובץ';
        const toTxt = x.added.map((a) => shiftLabel(shifts, a.id)).join(', ') || 'לא משובץ';
        return `• ${s ? fullName(s) : '?'}: ${fromTxt} ← ${toTxt}`;
      });
      if (diff.length > 12) lines.push(`ועוד ${diff.length - 12} חיילים`);
      if (!before) lines = [`נבנה שבצ״ק חדש (${out.schedules[key].assignments.length} שיבוצים).`];
      return out;
    });
    push({ id: nextId++, role: 'system', tone: 'ok', text: lines.length ? `שובץ מחדש (${period.days.map(shortDayLabel).join(' + ')}). מי זז, מאיפה לאן:\n${lines.join('\n')}` : 'שובץ מחדש. אף אחד לא זז.' });
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: space.md, gap: space.sm, paddingBottom: space.xl }}>
        {!connected ? (
          <View style={{ backgroundColor: colors.warnBg, borderRadius: radius, padding: space.md, gap: 4 }}>
            <Text style={{ fontWeight: '700' }}>העוזר לא מחובר</Text>
            <Muted>
              {cloudConfigured
                ? 'העוזר עובד דרך השרת של היחידה. מתחברים ובוחרים יחידה במסך ״חשבון וסנכרון״ (גלגל השיניים למעלה).'
                : 'העוזר צריך שרת שמחזיק את מפתח ה-AI, כדי שהמפתח לא יישב בתוך האפליקציה. האפליקציה הזו לא מחוברת לשרת, אז מוסיפים אילוצים במסך ״אילוצים״.'}
            </Muted>
            {cloudConfigured ? <Button small kind="secondary" title="להתחברות" onPress={() => router.push('/account')} /> : null}
            {devMode ? <Muted style={{ fontSize: 12 }}>מצב פיתוח: אפשר לבדוק את כרטיסי האישור עם ‎/tool add_constraint {'{…}'}</Muted> : null}
          </View>
        ) : null}

        {!msgs.length ? (
          <View style={{ gap: 6 }}>
            <Muted>אפשר לבקש בעברית חופשית. העוזר לא משבץ בעצמו: הוא מציע שינוי, ושום דבר לא נשמר עד שמאשרים.</Muted>
            <Row style={{ flexWrap: 'wrap' }} gap={6}>
              {EXAMPLES.map((e) => (
                <Chip key={e} label={e} onPress={() => setInput(e)} />
              ))}
            </Row>
          </View>
        ) : null}

        {msgs.map((m) => {
          if (m.role === 'user') return <Bubble key={m.id} side="user" text={m.text} />;
          if (m.role === 'system') return <Bubble key={m.id} side="assistant" text={m.text} tone={m.tone} />;
          return (
            <View key={m.id} style={{ gap: space.sm }}>
              {m.items.map((it, idx) => (
                <Card key={idx} res={it.res} state={it.state} onApprove={() => approve(m, idx)} onEdit={() => edit(m, idx)} onCancel={() => setItem(m.id, idx, 'cancelled')} onOption={send} />
              ))}
              {m.items.some((it) => it.state === 'applied') && !m.resolved ? (
                <Button
                  small
                  kind="secondary"
                  title="לשבץ מחדש עכשיו?"
                  onPress={() => {
                    setMsgs((x) => x.map((y) => (y.id === m.id && y.role === 'assistant' ? { ...y, resolved: 'yes' } : y)));
                    setTimeout(resolve, 30);
                  }}
                />
              ) : null}
            </View>
          );
        })}
        {busy ? <Muted>חושב…</Muted> : null}
      </ScrollView>

      <Row style={{ padding: space.sm, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}>
        <TextInput
          accessibilityLabel="בקשה לעוזר"
          placeholder="למשל: שמעון לא בש.ג. מחר בלילה"
          placeholderTextColor={colors.faint}
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => send(input)}
          multiline
          style={{ flex: 1, maxHeight: 120, backgroundColor: colors.bg, borderRadius: radius, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 8, textAlign: 'right' }}
        />
        <Pressable accessibilityRole="button" accessibilityLabel="שליחה" onPress={() => send(input)} disabled={busy || !input.trim()} style={{ padding: 8, opacity: busy || !input.trim() ? 0.4 : 1 }}>
          <Ionicons name="send" size={22} color={colors.primary} style={{ transform: [{ scaleX: -1 }] }} />
        </Pressable>
      </Row>
    </KeyboardAvoidingView>
  );
}

function describe(res: Resolution): string {
  switch (res.kind) {
    case 'action':
      return res.summary;
    case 'answer':
      return res.text;
    case 'clarify':
      return res.question;
    case 'error':
      return res.message;
  }
}

function Bubble({ side, text, tone }: { side: 'user' | 'assistant'; text: string; tone?: 'error' | 'ok' }) {
  const bg = side === 'user' ? colors.primary : tone === 'error' ? colors.dangerBg : tone === 'ok' ? colors.okBg : colors.card;
  const fg = side === 'user' ? colors.primaryText : tone === 'error' ? colors.danger : colors.text;
  return (
    <View style={{ alignSelf: side === 'user' ? 'flex-start' : 'flex-end', maxWidth: '88%', backgroundColor: bg, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, borderWidth: side === 'user' ? 0 : 1, borderColor: colors.border }}>
      <Text style={{ color: fg }}>{text}</Text>
    </View>
  );
}

function Card({
  res,
  state,
  onApprove,
  onEdit,
  onCancel,
  onOption,
}: {
  res: Resolution;
  state: ItemState;
  onApprove: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onOption: (text: string) => void;
}) {
  if (res.kind === 'answer') return <Bubble side="assistant" text={res.text} />;
  if (res.kind === 'error') return <Bubble side="assistant" text={res.message} tone="error" />;
  if (res.kind === 'clarify') {
    return (
      <View style={{ alignSelf: 'flex-end', maxWidth: '88%', gap: 6 }}>
        <Bubble side="assistant" text={res.question} />
        {res.options.length ? (
          <Row style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }} gap={6}>
            {res.options.map((o) => (
              <Chip key={o} label={o} onPress={() => onOption(o)} />
            ))}
          </Row>
        ) : null}
      </View>
    );
  }
  const editable = res.action.kind === 'add_constraint' || res.action.kind === 'set_availability';
  return (
    <View style={{ alignSelf: 'flex-end', width: '92%', backgroundColor: colors.card, borderRadius: radius, borderWidth: 1, borderColor: state === 'applied' ? colors.ok : colors.primary, padding: space.md, gap: space.sm }}>
      <Text style={{ fontWeight: '600' }}>{res.summary}</Text>
      {state === 'pending' ? (
        <Row gap={6}>
          <Button small title="אשר" onPress={onApprove} style={{ flex: 1 }} />
          {editable ? <Button small kind="secondary" title="ערוך" onPress={onEdit} style={{ flex: 1 }} /> : null}
          <Button small kind="ghost" title="בטל" onPress={onCancel} style={{ flex: 1 }} />
        </Row>
      ) : (
        <Muted style={{ color: state === 'applied' ? colors.ok : colors.muted }}>{state === 'applied' ? 'נשמר ✓' : 'בוטל'}</Muted>
      )}
    </View>
  );
}
