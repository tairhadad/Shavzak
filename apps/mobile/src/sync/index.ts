/**
 * Cloud account and sync, wired to the app store. Screens use `useAccount` and the actions below;
 * they never talk to Supabase directly.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FunctionsHttpError, type RealtimeChannel } from '@supabase/supabase-js';
import {
  AssistantUnavailableError,
  SCHEDULE_READER_TOOL_NAME,
  type AssistantBackend,
  type AssistantReply,
  type AssistantRequest,
  type ScheduleReadContext,
} from '@shavzak/scheduler';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { useApp } from '@/data/store';
import { supabase } from './client';
import { cloudConfigured } from './config';
import { EMPTY_SYNC, SyncCore, queueAll, type PushItem, type RemoteDoc, type SyncState, type Transport } from './core';
import { DOC_KINDS } from './docs';
import { normalizeHistory } from './history';

export { cloudConfigured };

export type Role = 'owner' | 'editor';
export interface UnitInfo {
  unitId: string;
  unitName: string;
  role: Role;
}
export interface Member {
  email: string;
  role: Role;
  joined: boolean;
}
export type SyncStatus = 'off' | 'idle' | 'syncing' | 'error';

interface AccountState {
  email?: string;
  unit?: UnitInfo;
  sync: SyncState;
  lastSyncAt?: number;
  status: SyncStatus;
  error?: string;
  /** schedules replaced by another editor's version, to tell the user */
  conflictNotice?: string;
  hydrated: boolean;
}

export const useAccount = create<AccountState>()(
  persist(
    (): AccountState => ({ sync: EMPTY_SYNC, status: 'off', hydrated: false }),
    {
      name: 'shavzak-account',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ email: s.email, unit: s.unit, sync: s.sync, lastSyncAt: s.lastSyncAt }) as AccountState,
      onRehydrateStorage: () => () => useAccount.setState({ hydrated: true }),
    },
  ),
);

/** Hebrew message for anything that went wrong talking to the server. */
export function errorText(e: unknown, during: 'sync' | 'action' = 'action'): string {
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  if (/network|fetch|timeout|Failed to send a request/i.test(msg)) {
    return during === 'sync' ? 'אין חיבור לשרת. השינויים נשמרים במכשיר ויישלחו כשיחזור החיבור.' : 'אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.';
  }
  if (/token has expired|invalid.*otp|otp.*(invalid|expired)/i.test(msg)) return 'הקוד שגוי או שפג תוקפו. אפשר לבקש קוד חדש.';
  if (/security purposes|request this after/i.test(msg)) return 'אפשר לבקש קוד חדש רק פעם בדקה. נסו שוב עוד רגע.';
  if (/rate limit|too many/i.test(msg)) return 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.';
  if (/not a member/i.test(msg)) return 'אין לך הרשאה ליחידה הזו (אולי הוסרת ממנה).';
  if (/only the owner/i.test(msg)) return 'רק מי שיצר את היחידה יכול להסיר עורכים.';
  if (/unit is full/i.test(msg)) return 'אפשר עד 10 עורכים ביחידה.';
  if (/not authenticated|JWT/i.test(msg)) return 'צריך להתחבר מחדש.';
  return msg || 'שגיאה לא ידועה';
}

// ---------------------------------------------------------------- transport

function requireClient() {
  const c = supabase();
  if (!c) throw new Error('השרת לא מוגדר באפליקציה הזו.');
  return c;
}

const supabaseTransport: Transport = {
  async push(unitId: string, docs: PushItem[]) {
    const { data, error } = await requireClient().rpc('push_docs', { p_unit: unitId, p_docs: docs });
    if (error) throw error;
    return data as { applied: Array<{ kind: string; id: string; rev: number; seq: number }>; conflicts: RemoteDoc[] };
  },
  async pull(unitId: string, afterSeq: number, limit: number) {
    const { data, error } = await requireClient()
      .from('docs')
      .select('kind, id, data, deleted, rev, seq')
      .eq('unit_id', unitId)
      .gt('seq', afterSeq)
      .order('seq', { ascending: true })
      .limit(limit);
    if (error) throw error;
    // seq is bigint: it arrives as a number while it's small enough, guard anyway
    return (data ?? [])
      .filter((d) => (DOC_KINDS as readonly string[]).includes(d.kind))
      .map((d) => ({ ...d, seq: Number(d.seq), rev: Number(d.rev) })) as RemoteDoc[];
  },
};

// ---------------------------------------------------------------- engine

let core: SyncCore | null = null;
let channel: RealtimeChannel | null = null;
let unsubscribeStore: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let applyingRemote = false;
let appStateSub: { remove(): void } | null = null;

function scheduleSync(delay = 1500) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

export async function syncNow(): Promise<void> {
  if (!core) return;
  useAccount.setState({ status: 'syncing', error: undefined });
  try {
    await core.sync();
    useAccount.setState({ status: 'idle', lastSyncAt: Date.now() });
  } catch (e) {
    useAccount.setState({ status: 'error', error: errorText(e, 'sync') });
    scheduleSync(30_000); // keep retrying quietly
  }
}

function stopEngine() {
  if (timer) clearTimeout(timer);
  timer = null;
  unsubscribeStore?.();
  unsubscribeStore = null;
  appStateSub?.remove();
  appStateSub = null;
  if (channel) void supabase()?.removeChannel(channel);
  channel = null;
  core = null;
  useAccount.setState({ status: 'off' });
}

function startEngine(unitId: string) {
  stopEngine();
  const client = requireClient();
  core = new SyncCore(supabaseTransport, unitId, useAccount.getState().sync, {
    getData: () => useApp.getState().data,
    applyRemote: (fn) => {
      applyingRemote = true;
      try {
        useApp.getState().update(fn);
      } finally {
        applyingRemote = false;
      }
    },
    saveState: (sync) => useAccount.setState({ sync }),
    onConflict: (docs) =>
      useAccount.setState({
        conflictNotice: `${docs.length === 1 ? 'שבצ״ק אחד נערך' : `${docs.length} שבצ״קים נערכו`} במקביל במכשיר אחר. נטענה הגרסה ששמורה בשרת; כדאי לבדוק ולערוך שוב אם צריך.`,
      }),
  });
  unsubscribeStore = useApp.subscribe((s, prev) => {
    if (applyingRemote || s.data === prev.data || !core) return;
    core.noteLocal(prev.data, s.data);
    scheduleSync();
  });
  channel = client
    .channel(`docs:${unitId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: `unit_id=eq.${unitId}` }, () => scheduleSync(300))
    .subscribe();
  appStateSub = AppState.addEventListener('change', (st) => {
    if (st === 'active') scheduleSync(0);
  });
  useAccount.setState({ status: 'idle' });
  void syncNow();
}

/** Call once both stores are loaded: resumes syncing if this device is signed in to a unit. */
export async function bootSync(): Promise<void> {
  const client = supabase();
  if (!client) return;
  const { data } = await client.auth.getSession();
  const { unit } = useAccount.getState();
  if (!data.session) {
    if (unit) useAccount.setState({ status: 'error', error: 'צריך להתחבר מחדש כדי להמשיך לסנכרן.' });
    return;
  }
  useAccount.setState({ email: data.session.user.email ?? useAccount.getState().email });
  if (unit) startEngine(unit.unitId);
}

// ---------------------------------------------------------------- login

export async function sendCode(email: string): Promise<void> {
  const { error } = await requireClient().auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
  if (error) throw new Error(errorText(error));
}

export async function verifyCode(email: string, code: string): Promise<void> {
  const { data, error } = await requireClient().auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
  if (error || !data.session) throw new Error(errorText(error ?? 'no session'));
  useAccount.setState({ email: data.session.user.email ?? email.trim().toLowerCase(), error: undefined });
}

export async function isSignedIn(): Promise<boolean> {
  const client = supabase();
  if (!client) return false;
  return !!(await client.auth.getSession()).data.session;
}

/** Units this person belongs to (links pending invitations on first login). */
export async function myUnits(): Promise<UnitInfo[]> {
  const { data, error } = await requireClient().rpc('join_my_units');
  if (error) throw new Error(errorText(error));
  return (data as Array<{ unit_id: string; unit_name: string; role: Role }>).map((u) => ({ unitId: u.unit_id, unitName: u.unit_name, role: u.role }));
}

/** New unit: everything on this device is uploaded to it. */
export async function createUnit(name: string): Promise<void> {
  const { data, error } = await requireClient().rpc('create_unit', { p_name: name.trim() });
  if (error) throw new Error(errorText(error));
  useAccount.setState({
    unit: { unitId: data as string, unitName: name.trim(), role: 'owner' },
    sync: queueAll(EMPTY_SYNC, useApp.getState().data),
    conflictNotice: undefined,
  });
  startEngine(data as string);
}

/** Existing unit: this device's data is replaced by the unit's. */
export function joinUnit(unit: UnitInfo): void {
  stopEngine();
  useApp.getState().reset();
  useAccount.setState({ unit, sync: EMPTY_SYNC, conflictNotice: undefined, lastSyncAt: undefined });
  startEngine(unit.unitId);
}

/** Sign out and remove the unit's data from this device (it stays on the server). */
export async function signOut(): Promise<void> {
  stopEngine();
  await supabase()?.auth.signOut().catch(() => undefined);
  useApp.getState().reset();
  useAccount.setState({ email: undefined, unit: undefined, sync: EMPTY_SYNC, lastSyncAt: undefined, error: undefined, conflictNotice: undefined, status: 'off' });
}

export const pendingCount = (s: AccountState) => Object.keys(s.sync.outbox).length;

// ---------------------------------------------------------------- members

export async function listMembers(unitId: string): Promise<Member[]> {
  const { data, error } = await requireClient().from('unit_members').select('email, role, user_id').eq('unit_id', unitId).order('created_at');
  if (error) throw new Error(errorText(error));
  return (data ?? []).map((m) => ({ email: m.email as string, role: m.role as Role, joined: !!m.user_id }));
}

export async function inviteMember(unitId: string, email: string): Promise<void> {
  const { error } = await requireClient().rpc('invite_member', { p_unit: unitId, p_email: email.trim().toLowerCase() });
  if (error) throw new Error(errorText(error));
}

export async function removeMember(unitId: string, email: string): Promise<void> {
  const { error } = await requireClient().rpc('remove_member', { p_unit: unitId, p_email: email });
  if (error) throw new Error(errorText(error));
}

// ---------------------------------------------------------------- assistant

/** Sends assistant requests to the ai-assistant Edge Function, which holds the API key. */
export const cloudAssistant: AssistantBackend = {
  get available() {
    return cloudConfigured && !!useAccount.getState().unit;
  },
  async send(request: AssistantRequest): Promise<AssistantReply> {
    const unit = useAccount.getState().unit;
    const client = supabase();
    if (!client || !unit) throw new AssistantUnavailableError();
    const { data, error } = await client.functions.invoke('ai-assistant', {
      body: { unitId: unit.unitId, messages: normalizeHistory(request.messages), context: request.context },
    });
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const body = await (error.context as Response).json().catch(() => null);
        throw new Error(body?.error ?? 'העוזר לא זמין כרגע.');
      }
      throw new Error(errorText(error));
    }
    const reply = data as Partial<AssistantReply>;
    return { text: reply.text, toolCalls: Array.isArray(reply.toolCalls) ? reply.toolCalls : [] };
  },
};

/**
 * Send a past schedule (PDF or picture) to the server, where Claude reads it. Returns the raw tool input;
 * resolveHistory() checks it. Only the file and names go out (approved by the security officer).
 */
export async function readScheduleWithAI(
  file: { mediaType: string; data: string },
  context: ScheduleReadContext,
): Promise<unknown> {
  const unit = useAccount.getState().unit;
  const client = supabase();
  if (!client || !unit) throw new Error('כדי לקרוא שבצ״ק מקובץ צריך להתחבר לשרת (גלגל השיניים למעלה).');
  const { data, error } = await client.functions.invoke('ai-assistant', {
    body: { unitId: unit.unitId, kind: 'read_schedule', file, context },
  });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = await (error.context as Response).json().catch(() => null);
      throw new Error(body?.error ?? 'הקריאה נכשלה. נסו שוב.');
    }
    throw new Error(errorText(error));
  }
  const call = (data as Partial<AssistantReply> | null)?.toolCalls?.find((c) => c.name === SCHEDULE_READER_TOOL_NAME);
  if (!call) throw new Error('העוזר לא הצליח לקרוא את הטבלה בקובץ.');
  return call.input;
}
