/**
 * Checks the body the app sends to ai-assistant. Hand-written (no imports) so it runs in Deno and in
 * the Node tests alike. Limits keep one call small: a unit has at most a few hundred soldiers.
 */

export interface AssistantCallBody {
  unitId: string;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  context: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MESSAGES = 20;
const MAX_TEXT = 2000;
const MAX_CONTEXT_CHARS = 100_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max;

export function checkRequest(raw: unknown): { ok: true; body: AssistantCallBody } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'גוף הבקשה חסר.' };
  const { unitId, messages, context } = raw;
  if (typeof unitId !== 'string' || !UUID.test(unitId)) return { ok: false, error: 'יחידה לא תקינה.' };

  if (!Array.isArray(messages) || !messages.length || messages.length > MAX_MESSAGES) return { ok: false, error: 'השיחה ארוכה מדי או ריקה.' };
  for (const [i, m] of messages.entries()) {
    if (!isObj(m) || (m.role !== 'user' && m.role !== 'assistant') || !isStr(m.text, MAX_TEXT) || !m.text.trim()) {
      return { ok: false, error: 'הודעה לא תקינה בשיחה.' };
    }
    if (m.role !== (i % 2 === 0 ? 'user' : 'assistant')) return { ok: false, error: 'סדר ההודעות בשיחה לא תקין.' };
  }
  if (messages[messages.length - 1].role !== 'user') return { ok: false, error: 'ההודעה האחרונה חייבת להיות של המשתמש.' };

  if (!isObj(context) || JSON.stringify(context).length > MAX_CONTEXT_CHARS) return { ok: false, error: 'נתוני ההקשר לא תקינים.' };
  const { now, soldiers, platoons, tasks, scheduleDays } = context;
  const ok =
    isObj(now) && isStr(now.date, 10) && isStr(now.time, 5) && isStr(now.weekday, 20) &&
    Array.isArray(soldiers) && soldiers.length <= 1000 &&
    soldiers.every((s) => isObj(s) && isStr(s.id, 100) && isStr(s.name, 120) && isStr(s.platoon, 80) && typeof s.commander === 'boolean') &&
    Array.isArray(platoons) && platoons.length <= 50 && platoons.every((p) => isStr(p, 80)) &&
    Array.isArray(tasks) && tasks.length <= 100 && tasks.every((t) => isObj(t) && isStr(t.id, 100) && isStr(t.name, 80)) &&
    Array.isArray(scheduleDays) && scheduleDays.length <= 400 && scheduleDays.every((d) => isStr(d, 10));
  if (!ok) return { ok: false, error: 'נתוני ההקשר לא תקינים.' };

  return { ok: true, body: { unitId, messages: messages as AssistantCallBody['messages'], context } };
}

// ---------- reading a past schedule from a PDF / picture ----------

export const READ_MEDIA_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export type ReadMediaType = (typeof READ_MEDIA_TYPES)[number];

export interface ReadScheduleBody {
  unitId: string;
  kind: 'read_schedule';
  file: { mediaType: ReadMediaType; data: string };
  context: { tasks: string[]; soldiers: Array<{ name: string; platoon: string }> };
}

/** About 6 MB of file; a one-page schedule is a few hundred KB. */
export const MAX_FILE_BASE64 = 8_000_000;

export function checkReadSchedule(raw: unknown): { ok: true; body: ReadScheduleBody } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'גוף הבקשה חסר.' };
  const { unitId, file, context } = raw;
  if (typeof unitId !== 'string' || !UUID.test(unitId)) return { ok: false, error: 'יחידה לא תקינה.' };
  if (!isObj(file) || !READ_MEDIA_TYPES.includes(file.mediaType as ReadMediaType)) return { ok: false, error: 'אפשר לקרוא רק PDF או תמונה (JPEG, PNG, WebP).' };
  if (typeof file.data !== 'string' || !file.data || file.data.length > MAX_FILE_BASE64 || !/^[A-Za-z0-9+/]+=*$/.test(file.data))
    return { ok: false, error: 'הקובץ גדול מדי או לא תקין.' };
  const ok =
    isObj(context) &&
    Array.isArray(context.tasks) && context.tasks.length <= 100 && context.tasks.every((t) => isStr(t, 80)) &&
    Array.isArray(context.soldiers) && context.soldiers.length <= 1000 &&
    context.soldiers.every((s) => isObj(s) && isStr(s.name, 120) && isStr(s.platoon, 80));
  if (!ok) return { ok: false, error: 'נתוני ההקשר לא תקינים.' };
  return { ok: true, body: raw as unknown as ReadScheduleBody };
}
