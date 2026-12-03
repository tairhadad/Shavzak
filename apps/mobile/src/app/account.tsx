import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useData } from '@/data/store';
import {
  cloudConfigured,
  createUnit,
  inviteMember,
  isSignedIn,
  joinUnit,
  listMembers,
  myUnits,
  pendingCount,
  removeMember,
  sendCode,
  signOut,
  syncNow,
  useAccount,
  verifyCode,
  type Member,
  type UnitInfo,
} from '@/sync';
import { confirm } from '@/ui/confirm';
import { clockTimeLabel } from '@/ui/format';
import { Badge, Button, Card, Field, Muted, Row, Text, Title } from '@/ui/kit';
import { colors, space } from '@/ui/theme';

/** Connection to the shared server: sign in, choose the unit, editors, sync status. */
export default function AccountScreen() {
  const unit = useAccount((s) => s.unit);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    void isSignedIn().then(setSignedIn);
  }, [unit]);

  let body;
  if (!cloudConfigured) body = <NotConfigured />;
  else if (signedIn === null) body = null;
  else if (!signedIn) body = <SignIn onDone={() => setSignedIn(true)} />;
  else if (!unit) body = <ChooseUnit />;
  else body = <UnitPanel unit={unit} />;

  return <ScrollView contentContainerStyle={{ padding: space.md, gap: space.md, paddingBottom: space.xl }}>{body}</ScrollView>;
}

function NotConfigured() {
  return (
    <Card style={{ gap: 6 }}>
      <Title>עובדים על המכשיר בלבד</Title>
      <Muted>הגרסה הזו של האפליקציה לא מחוברת לשרת, ולכן הנתונים נשמרים רק בטלפון הזה ואין סנכרון בין עורכים ואין עוזר AI.</Muted>
      <Muted>כדי לחבר: יוצרים פרויקט Supabase לפי docs/SUPABASE.md ובונים את האפליקציה מחדש עם כתובת השרת.</Muted>
    </Card>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(useAccount.getState().email ?? '');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 4 }}>
      <Title>התחברות</Title>
      <Muted style={{ marginBottom: space.sm }}>רק מי שעורך את השבצ״ק מתחבר. שולחים קוד חד-פעמי למייל, בלי סיסמה.</Muted>
      <Field label="מייל" value={email} onChangeText={setEmail} keyboardType="email-address" placeholder="name@example.com" />
      {!sent ? (
        <Button title="שליחת קוד" disabled={!emailOk} busy={busy} onPress={() => run(async () => (await sendCode(email), setSent(true)))} />
      ) : (
        <>
          <Field label="הקוד מהמייל" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="123456" />
          <Button title="כניסה" disabled={code.length < 6} busy={busy} onPress={() => run(async () => (await verifyCode(email, code), onDone()))} />
          <Button title="שליחת קוד חדש" kind="ghost" disabled={busy} onPress={() => run(() => sendCode(email))} />
        </>
      )}
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
    </Card>
  );
}

function ChooseUnit() {
  const data = useData();
  const [units, setUnits] = useState<UnitInfo[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const hasLocal = data.soldiers.length > 0 || data.tasks.length > 0 || Object.keys(data.schedules).length > 0;

  const load = () =>
    myUnits()
      .then(setUnits)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await createUnit(name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const join = async (u: UnitInfo) => {
    if (hasLocal && !(await confirm(`להצטרף ל${u.unitName}?`, 'הנתונים שעל המכשיר הזה יוחלפו בנתוני היחידה מהשרת.', 'הצטרפות'))) return;
    joinUnit(u);
  };

  return (
    <>
      {units?.length ? (
        <Card style={{ gap: space.sm }}>
          <Title>היחידות שלך</Title>
          {units.map((u) => (
            <Row key={u.unitId} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontWeight: '600' }}>{u.unitName}</Text>
              <Button small title="כניסה" onPress={() => join(u)} />
            </Row>
          ))}
        </Card>
      ) : null}
      <Card style={{ gap: 4 }}>
        <Title>יחידה חדשה</Title>
        <Muted style={{ marginBottom: space.sm }}>
          {hasLocal ? 'החיילים, המשימות והשבצ״קים שכבר על המכשיר יעלו ליחידה החדשה. ' : ''}
          אחרי היצירה מזמינים את שאר העורכים לפי המייל שלהם.
        </Muted>
        <Field label="שם היחידה" value={name} onChangeText={setName} placeholder="למשל פלוגה ד׳" />
        <Button title="יצירת יחידה" disabled={!name.trim()} busy={busy} onPress={create} />
      </Card>
      {units && !units.length ? <Muted>מחכים להזמנה? בקשו מהעורך שיצר את היחידה להוסיף את המייל שלכם, ואז לחצו ״רענון״.</Muted> : null}
      <Button title="רענון" kind="secondary" onPress={load} />
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      <SignOutButton />
    </>
  );
}

function UnitPanel({ unit }: { unit: UnitInfo }) {
  const account = useAccount();
  const pending = pendingCount(account);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = () =>
    listMembers(unit.unitId)
      .then(setMembers)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    void load();
  }, [unit.unitId]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const status =
    account.status === 'syncing'
      ? { label: 'מסנכרן…', tone: 'primary' as const }
      : account.status === 'error'
        ? { label: 'לא מסונכרן', tone: 'danger' as const }
        : pending
          ? { label: `${pending} שינויים ממתינים`, tone: 'warn' as const }
          : { label: 'מסונכרן', tone: 'ok' as const };

  return (
    <>
      {account.conflictNotice ? (
        <Card style={{ gap: 6, backgroundColor: colors.warnBg }}>
          <Text>{account.conflictNotice}</Text>
          <Button small kind="secondary" title="הבנתי" onPress={() => useAccount.setState({ conflictNotice: undefined })} />
        </Card>
      ) : null}

      <Card style={{ gap: 6 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Title>{unit.unitName}</Title>
          <Badge label={status.label} tone={status.tone} />
        </Row>
        <Muted>מחובר/ת בתור {account.email}</Muted>
        {account.lastSyncAt ? <Muted>סנכרון אחרון: {clockTimeLabel(account.lastSyncAt)}</Muted> : null}
        {account.error ? <Text style={{ color: colors.danger }}>{account.error}</Text> : null}
        <Button small kind="secondary" title="סנכרון עכשיו" busy={account.status === 'syncing'} onPress={() => void syncNow()} />
      </Card>

      <Card style={{ gap: space.sm }}>
        <Title>עורכים</Title>
        <Muted>כל העורכים יכולים לערוך הכול. רק מי שיצר את היחידה יכול להסיר עורכים.</Muted>
        {members?.map((m) => (
          <Row key={m.email} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexShrink: 1 }}>
              <Text style={{ writingDirection: 'ltr', textAlign: 'right' }}>{m.email}</Text>
              <Muted style={{ fontSize: 12 }}>{m.role === 'owner' ? 'יצר/ה את היחידה' : m.joined ? 'עורך/ת' : 'הוזמן/ה, עוד לא התחבר/ה'}</Muted>
            </View>
            {unit.role === 'owner' && m.role !== 'owner' ? (
              <Button
                small
                kind="ghost"
                title="הסרה"
                disabled={busy}
                onPress={async () => {
                  if (await confirm('להסיר את העורך?', m.email, 'הסרה')) void act(() => removeMember(unit.unitId, m.email));
                }}
              />
            ) : null}
          </Row>
        ))}
        <Field label="הזמנת עורך לפי מייל" value={invite} onChangeText={setInvite} keyboardType="email-address" placeholder="name@example.com" />
        <Button
          title="הזמנה"
          disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(invite.trim())}
          busy={busy}
          onPress={() => act(async () => (await inviteMember(unit.unitId, invite), setInvite('')))}
        />
        <Muted style={{ fontSize: 12 }}>המוזמן/ת מתקין/ה את האפליקציה, מתחבר/ת עם המייל הזה, והיחידה מופיעה אצלו/ה.</Muted>
        {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      </Card>

      <SignOutButton />
    </>
  );
}

function SignOutButton() {
  const pending = useAccount(pendingCount);
  return (
    <Button
      title="התנתקות"
      kind="ghost"
      onPress={async () => {
        const warn = pending ? `יש ${pending} שינויים שעוד לא נשלחו לשרת, והם יאבדו. ` : '';
        if (await confirm('להתנתק?', `${warn}הנתונים יימחקו מהמכשיר הזה (הם נשארים בשרת).`, 'התנתקות')) await signOut();
      }}
    />
  );
}
