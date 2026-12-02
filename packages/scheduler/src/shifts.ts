import { MIN_PER_DAY, addDays, at, clockOf, dateOf, dayOfWeek, parseClock, scheduleDayOf } from './time';
import type { DateStr, Minute, Settings, Shift, Task } from './types';

export function shiftId(taskId: string, start: Minute): string {
  return `${taskId}@${dateOf(start)}T${clockOf(start)}`;
}

/**
 * Generate the shifts of every enabled task whose start lies in [from, to).
 *
 * Shifts repeat every `shiftDurationMin` in a 24-hour cycle that begins at the task's
 * `firstShiftStart`; a shift that would cross the end of the cycle is cut there
 * (e.g. 5-hour shifts → 5,5,5,5,4). `activeWindow` keeps only shifts starting inside
 * the window and cuts them at its end. `activeDays` filters by the schedule day.
 */
export function generateShifts(tasks: Task[], from: Minute, to: Minute, settings: Settings): Shift[] {
  const shifts: Shift[] = [];
  const firstDate = addDays(dateOf(from), -1);
  const lastDate = dateOf(to);
  for (const task of tasks) {
    if (task.disabled || task.shiftDurationMin <= 0) continue;
    for (let d = firstDate; d <= lastDate; d = addDays(d, 1)) {
      const cycleStart = at(d, task.firstShiftStart);
      const cycleEnd = cycleStart + MIN_PER_DAY;
      for (let s = cycleStart; s < cycleEnd; s += task.shiftDurationMin) {
        let e = Math.min(s + task.shiftDurationMin, cycleEnd);
        if (task.activeWindow) {
          const win = activeWindowAround(task, s);
          if (!win) continue;
          e = Math.min(e, win[1]);
        }
        if (s < from || s >= to || e <= s) continue;
        const day = scheduleDayOf(s, settings.dayStart);
        if (task.activeDays && task.activeDays.length && !task.activeDays.includes(dayOfWeek(day))) continue;
        shifts.push({ id: shiftId(task.id, s), taskId: task.id, start: s, end: e, day });
      }
    }
  }
  shifts.sort((a, b) => a.start - b.start || a.taskId.localeCompare(b.taskId));
  return shifts;
}

/** The occurrence of the task's active window containing instant `t`, if any. */
function activeWindowAround(task: Task, t: Minute): [Minute, Minute] | null {
  const w = task.activeWindow!;
  const ws = parseClock(w.from);
  let we = parseClock(w.to);
  if (we <= ws) we += MIN_PER_DAY;
  const base = Math.floor(t / MIN_PER_DAY) * MIN_PER_DAY;
  for (const b of [base - MIN_PER_DAY, base]) {
    if (t >= b + ws && t < b + we) return [b + ws, b + we];
  }
  return null;
}

export function shiftsByDay(shifts: Shift[]): Map<DateStr, Shift[]> {
  const m = new Map<DateStr, Shift[]>();
  for (const s of shifts) {
    const list = m.get(s.day) ?? [];
    list.push(s);
    m.set(s.day, list);
  }
  return m;
}
