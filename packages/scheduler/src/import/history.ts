/**
 * A past schedule read from a PDF or picture (by the AI, see assistant/prompt.ts SCHEDULE_READER_TOOL)
 * turned into shifts and locked assignments, so the solver counts it as history (rest, fairness, variety).
 * Everything the model returned is checked here; names and tasks that do not match are reported, not guessed.
 */
import { z } from 'zod';
import { matchPlatoon, matchSoldier, matchTask } from '../assistant/match';
import { roleFor } from '../manual';
import { shiftId } from '../shifts';
import { MIN_PER_DAY, addDays, at, parseClock } from '../time';
import type { Assignment, DateStr, SchedulingData, Shift } from '../types';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const dayInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  tasks: z
    .array(
      z.object({
        task: z.string().min(1).max(80),
        shifts: z
          .array(
            z.object({
              from: clock,
              to: clock,
              people: z.array(z.object({ name: z.string().min(1).max(80), platoon: z.string().max(40).optional(), note: z.string().max(80).optional() })).max(60),
              missing: z.number().int().min(0).max(60).optional(),
            }),
          )
          .max(30),
      }),
    )
    .max(60),
});
/** One day (the reader's first version), or several days from one file (Friday and Saturday side by side). */
export const readScheduleInput = z.union([z.object({ days: z.array(dayInput).min(1).max(7) }), dayInput]);
export type ReadScheduleInput = z.infer<typeof readScheduleInput>;
type DayInput = z.infer<typeof dayInput>;

export interface HistoryDay {
  date: DateStr;
  shifts: Shift[];
  assignments: Assignment[];
  /** names in the file that match no soldier (or more than one), with where they appeared */
  unknownNames: string[];
  unknownTasks: string[];
  /** seats marked "חסר באישור" */
  missing: number;
  warnings: string[];
}

/** "שבצק 041226.jpeg", "שבצק_031226.pdf" → 2026-12-04 / 2026-12-03 */
export function dateFromFileName(name: string): DateStr | null {
  const m = /(?:^|\D)(\d{2})[._-]?(\d{2})[._-]?(\d{2}|\d{4})(?:\D|$)/.exec(name);
  if (!m) return null;
  const [d, mo] = [Number(m[1]), Number(m[2])];
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

type HistoryData = Pick<SchedulingData, 'soldiers' | 'tasks' | 'platoons' | 'settings'> & Partial<SchedulingData>;

/** A file with one day (see resolveHistoryDays for files with several). */
export function resolveHistory(raw: unknown, data: HistoryData, fallbackDate: DateStr | null): { ok: true; day: HistoryDay } | { ok: false; error: string } {
  const r = resolveHistoryDays(raw, data, fallbackDate);
  return r.ok ? { ok: true, day: r.days[0] } : r;
}

/**
 * Every day in the file, in date order. A day without a date in the file takes the day after the
 * one before it, or the date in the file name for the first.
 */
export function resolveHistoryDays(raw: unknown, data: HistoryData, fallbackDate: DateStr | null): { ok: true; days: HistoryDay[] } | { ok: false; error: string } {
  const parsed = readScheduleInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'התשובה מהעוזר לא בפורמט הצפוי. נסו שוב.' };
  const list = 'days' in parsed.data ? parsed.data.days : [parsed.data];
  const days: HistoryDay[] = [];
  let prev: DateStr | null = null;
  for (const [i, input] of list.entries()) {
    const fallback: DateStr | null = prev ? addDays(prev, 1) : fallbackDate;
    const date: DateStr | null = input.date ?? fallback;
    if (!date) return { ok: false, error: 'לא נמצא תאריך בקובץ או בשם הקובץ.' };
    const warnings: string[] = [];
    if (i === 0 && input.date && fallbackDate && input.date !== fallbackDate) warnings.push(`בקובץ כתוב ${input.date} ובשם הקובץ ${fallbackDate}; נלקח התאריך מהקובץ.`);
    if (days.some((d) => d.date === date)) return { ok: false, error: `היום ${date} מופיע בקובץ פעמיים. נסו שוב.` };
    days.push(resolveDay(input, data, date, warnings));
    prev = date;
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  return { ok: true, days };
}

function resolveDay(input: DayInput, data: HistoryData, date: DateStr, warnings: string[]): HistoryDay {

  const dayStart = parseClock(data.settings.dayStart);
  const shifts: Shift[] = [];
  const assignments: Assignment[] = [];
  const unknownNames: string[] = [];
  const unknownTasks: string[] = [];
  let missing = 0;
  const full: SchedulingData = {
    platoons: data.platoons,
    soldiers: data.soldiers,
    tasks: data.tasks,
    availability: [],
    constraints: [],
    settings: data.settings,
  };

  for (const row of input.tasks) {
    const tm = matchTask(row.task, data.tasks);
    if (tm.kind !== 'one') {
      if (row.shifts.some((s) => s.people.length)) unknownTasks.push(row.task);
      continue;
    }
    const task = tm.item;
    for (const sh of row.shifts) {
      missing += sh.missing ?? 0;
      // the schedule day starts at dayStart: 02:00 belongs to the next calendar date
      const fromMin = parseClock(sh.from);
      const start = at(fromMin < dayStart ? addDays(date, 1) : date, sh.from);
      let end = start - fromMin + parseClock(sh.to);
      if (end <= start) end += MIN_PER_DAY;
      const shift: Shift = { id: shiftId(task.id, start), taskId: task.id, start, end, day: date };
      if (shifts.some((s) => s.id === shift.id)) {
        warnings.push(`${task.name} ${sh.from}-${sh.to} מופיעה פעמיים; נלקחה הראשונה.`);
        continue;
      }
      if (!sh.people.length) continue;
      shifts.push(shift);
      for (const p of sh.people) {
        let m = matchSoldier(p.name, data.soldiers);
        if (m.kind === 'many' && p.platoon) {
          const pm = matchPlatoon(p.platoon, data.platoons);
          const same = pm.kind === 'one' ? m.items.filter((s) => s.platoonId === pm.item.id) : [];
          if (same.length === 1) m = { kind: 'one', item: same[0] };
        }
        if (m.kind !== 'one') {
          unknownNames.push(`${p.name}${p.platoon ? ` ${p.platoon}` : ''} (${task.name} ${sh.from}-${sh.to})`);
          continue;
        }
        const soldier = m.item;
        if (assignments.some((a) => a.shiftId === shift.id && a.soldierId === soldier.id)) continue;
        assignments.push({
          id: `${shift.id}#${soldier.id}`,
          shiftId: shift.id,
          soldierId: soldier.id,
          role: roleFor(full, shift, soldier, assignments),
          locked: true,
          note: p.note?.trim() || undefined,
        });
      }
    }
  }
  return { date, shifts, assignments, unknownNames, unknownTasks, missing, warnings };
}

/** Standard base64 for the file sent to the AI (no Buffer/btoa needed, so it runs everywhere). */
export function toBase64(bytes: Uint8Array): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63] + abc[(n >> 6) & 63] + abc[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63] + '==';
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63] + abc[(n >> 6) & 63] + '=';
  }
  return out;
}
