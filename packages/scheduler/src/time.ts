import type { ClockTime, DateStr, Minute, TimeWindow } from './types';

export const MIN_PER_DAY = 24 * 60;

export function parseClock(t: ClockTime): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) throw new Error(`Invalid time "${t}", expected HH:mm`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) throw new Error(`Invalid time "${t}"`);
  return h * 60 + min;
}

export function formatClock(minOfDay: number): ClockTime {
  const m = ((minOfDay % MIN_PER_DAY) + MIN_PER_DAY) % MIN_PER_DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function dateToMin(date: DateStr): Minute {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Invalid date "${date}", expected YYYY-MM-DD`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 60000;
}

export function at(date: DateStr, time: ClockTime): Minute {
  return dateToMin(date) + parseClock(time);
}

export function dateOf(t: Minute): DateStr {
  return new Date(t * 60000).toISOString().slice(0, 10);
}

export function clockOf(t: Minute): ClockTime {
  return formatClock(t);
}

export function minuteOfDay(t: Minute): number {
  return ((t % MIN_PER_DAY) + MIN_PER_DAY) % MIN_PER_DAY;
}

export function addDays(date: DateStr, n: number): DateStr {
  return dateOf(dateToMin(date) + n * MIN_PER_DAY);
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(date: DateStr): number {
  return new Date(dateToMin(date) * 60000).getUTCDay();
}

/** The schedule day an instant belongs to (days start at `dayStart`). */
export function scheduleDayOf(t: Minute, dayStart: ClockTime): DateStr {
  return dateOf(t - parseClock(dayStart));
}

/** "02/12" */
export function formatDayMonth(t: Minute): string {
  const d = dateOf(t);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

/** "02/12 02:00-06:00" */
export function formatRange(from: Minute, to: Minute): string {
  return `${formatDayMonth(from)} ${clockOf(from)}-${clockOf(to)}`;
}

export function overlaps(aFrom: Minute, aTo: Minute, bFrom: Minute, bTo: Minute): boolean {
  return aFrom < bTo && bFrom < aTo;
}

export function overlapMin(aFrom: Minute, aTo: Minute, bFrom: Minute, bTo: Minute): number {
  return Math.max(0, Math.min(aTo, bTo) - Math.max(aFrom, bFrom));
}

/**
 * Concrete occurrences of a daily clock window that may intersect [from, to).
 * A window whose `to` <= `from` crosses midnight.
 */
export function windowOccurrences(window: TimeWindow, from: Minute, to: Minute): Array<[Minute, Minute]> {
  const ws = parseClock(window.from);
  let we = parseClock(window.to);
  if (we <= ws) we += MIN_PER_DAY;
  const out: Array<[Minute, Minute]> = [];
  const firstDay = Math.floor(from / MIN_PER_DAY) - 1;
  const lastDay = Math.floor(to / MIN_PER_DAY);
  for (let d = firstDay; d <= lastDay; d++) {
    const s = d * MIN_PER_DAY + ws;
    const e = d * MIN_PER_DAY + we;
    if (overlaps(s, e, from, to)) out.push([s, e]);
  }
  return out;
}

/** Minutes of [from, to) inside the daily window. */
export function minutesInWindow(window: TimeWindow, from: Minute, to: Minute): number {
  let total = 0;
  for (const [s, e] of windowOccurrences(window, from, to)) total += overlapMin(s, e, from, to);
  return total;
}
