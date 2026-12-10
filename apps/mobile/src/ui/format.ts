import { addDays, clockOf, dateOf, dayOfWeek, type Assignment, type Platoon, type Shift, type Soldier } from '@shavzak/scheduler';
import { PLATOON_PALETTE } from './theme';

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

export function fullName(s: Pick<Soldier, 'firstName' | 'lastName'>): string {
  return `${s.firstName} ${s.lastName}`.trim();
}

/** "רביעי 02/12/2026" */
export function dayLabel(date: string): string {
  return `${DAY_NAMES[dayOfWeek(date)]} ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

/** "רביעי 02/12" */
export function shortDayLabel(date: string): string {
  return `${DAY_NAMES[dayOfWeek(date)]} ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export function rangeLabel(from: number, to: number): string {
  return `${clockOf(from)}-${clockOf(to)}`;
}

/** "02/12 11:00" */
export function instantLabel(t: number): string {
  const d = dateOf(t);
  return `${d.slice(8, 10)}/${d.slice(5, 7)} ${clockOf(t)}`;
}

/** A real moment (Date.now() milliseconds) in local time: "14:05" today, else "02/12 14:05". */
export function clockTimeLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return new Date(now).toDateString() === d.toDateString() ? time : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${time}`;
}

export function hoursLabel(min: number | null): string {
  if (min === null) return 'לא שובץ לאחרונה';
  const h = min / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} ש׳ מנוחה`;
}

export function platoonColor(platoons: Platoon[], id: string): string {
  const i = platoons.findIndex((p) => p.id === id);
  const p = platoons[i];
  return p?.color ?? PLATOON_PALETTE[Math.max(0, i) % PLATOON_PALETTE.length];
}

/** Today as "YYYY-MM-DD" in local time. */
export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Next `n` days starting at `from`. */
export function daysFrom(from: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addDays(from, i));
}

export function isValidClock(t: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t.trim());
}

export const LEVEL_LABELS: Record<number, string> = { 0: 'לוחם', 1: 'מפקד', 2: 'קצין/סמל' };

export const KIND_LABELS: Record<string, string> = { home: 'בבית', leave: 'חופשה', sick: 'גימלים', course: 'קורס', other: 'לא זמין' };

/** Each text once, in first-seen order, with how many times it came (an empty seat per seat → "… (×4)"). */
export function uniqueTexts<T>(items: T[], text: (x: T) => string): Array<{ item: T; text: string; count: number }> {
  const out = new Map<string, { item: T; text: string; count: number }>();
  for (const x of items) {
    const t = text(x);
    const e = out.get(t);
    if (e) e.count++;
    else out.set(t, { item: x, text: t, count: 1 });
  }
  return [...out.values()];
}

/** " (×4)" for a repeated message, nothing for one. */
export const timesLabel = (n: number) => (n > 1 ? ` (×${n})` : '');

/** Current local wall-clock time as scheduler minutes (same "as if UTC" model as the solver). */
export function nowMinute(): number {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 60000;
}

/** " עד 15:00" / " מ-15:00" for a soldier holding only part of the shift. */
export function partLabel(a: Assignment, shift: Shift): string {
  const from = a.from !== undefined && a.from > shift.start ? ` מ-${clockOf(a.from)}` : '';
  const to = a.to !== undefined && a.to < shift.end ? ` עד ${clockOf(a.to)}` : '';
  return from + to;
}
