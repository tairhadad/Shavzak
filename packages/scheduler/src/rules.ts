/**
 * Rule logic shared by the validator and the solver.
 */
import { MIN_PER_DAY, at, dateOf, minuteOfDay, overlaps, parseClock, windowOccurrences } from './time';
import type { Availability, Constraint, Minute, QualificationRequirement, Settings, Shift, Soldier, Task, TimeWindow } from './types';

export interface BlockedInterval {
  from: Minute;
  to: Minute;
  availability: Availability;
  /** true for the part added after returning home (earliest shift after return) */
  returnBuffer: boolean;
}

export function isLeaveKind(a: Availability): boolean {
  return a.kind === 'home' || a.kind === 'leave';
}

/** Minutes between returning to base and the earliest allowed shift (14:00 − 11:00 = 3h). */
export function returnBufferMin(settings: Settings): number {
  return Math.max(0, parseClock(settings.earliestShiftAfterReturn) - parseClock(settings.returnTime));
}

/** Intervals in which a soldier may not work, including the post-return buffer. */
export function blockedIntervals(availability: Availability[], settings: Settings): Map<string, BlockedInterval[]> {
  const buffer = returnBufferMin(settings);
  const out = new Map<string, BlockedInterval[]>();
  for (const a of availability) {
    const list = out.get(a.soldierId) ?? [];
    list.push({ from: a.from, to: a.to, availability: a, returnBuffer: false });
    if (isLeaveKind(a) && buffer > 0) list.push({ from: a.to, to: a.to + buffer, availability: a, returnBuffer: true });
    out.set(a.soldierId, list);
  }
  return out;
}

export interface PreLeaveWindow {
  from: Minute;
  to: Minute;
  availability: Availability;
}

/**
 * The quiet-night window before each departure home: the last occurrence of
 * `preLeaveSleepWindow` that ends at or before the departure, within 24 hours of it.
 */
export function preLeaveWindows(availability: Availability[], settings: Settings): Map<string, PreLeaveWindow[]> {
  const out = new Map<string, PreLeaveWindow[]>();
  for (const a of availability) {
    if (!isLeaveKind(a)) continue;
    const occ = windowOccurrences(settings.preLeaveSleepWindow, a.from - MIN_PER_DAY, a.from)
      .filter(([, e]) => e <= a.from)
      .sort((x, y) => y[1] - x[1]);
    if (!occ.length) continue;
    const list = out.get(a.soldierId) ?? [];
    list.push({ from: occ[0][0], to: occ[0][1], availability: a });
    out.set(a.soldierId, list);
  }
  return out;
}

export function constraintAppliesTo(c: Constraint, s: Soldier): boolean {
  if (c.soldierId) return c.soldierId === s.id;
  if (c.platoonId && c.platoonId !== s.platoonId) return false;
  if (c.minCommanderLevel !== undefined && s.commanderLevel < c.minCommanderLevel) return false;
  return true;
}

/** Is the shift inside the constraint's date range (by schedule day, inclusive)? */
export function inDateRange(c: Constraint, shift: Shift): boolean {
  if (!c.dateRange) return true;
  return shift.day >= c.dateRange.from && shift.day <= c.dateRange.to;
}

function hitsWindow(window: { from: string; to: string } | undefined, from: Minute, to: Minute): boolean {
  if (!window) return true;
  return windowOccurrences(window, from, to).some(([s, e]) => overlaps(s, e, from, to));
}

/**
 * Does assigning `shift` break a per-shift constraint (cannot_task, cannot_time, only_task, no_night)?
 * Constraints that depend on other assignments (pairs, max per day, min rest) return false here.
 */
export function shiftBreaksConstraint(c: Constraint, shift: Shift, settings: Settings): boolean {
  if (!inDateRange(c, shift)) return false;
  const taskMatch = !c.taskIds || c.taskIds.length === 0 || c.taskIds.includes(shift.taskId);
  switch (c.type) {
    case 'cannot_task':
      return taskMatch && hitsWindow(c.timeWindow, shift.start, shift.end);
    case 'cannot_time':
      return hitsWindow(c.timeWindow, shift.start, shift.end) && (!c.taskIds?.length || taskMatch);
    case 'only_task':
      return !!c.taskIds?.length && !c.taskIds.includes(shift.taskId) && hitsWindow(c.timeWindow, shift.start, shift.end);
    case 'no_night':
      return hitsWindow(c.timeWindow ?? settings.nightWindow, shift.start, shift.end);
    default:
      return false;
  }
}

export function isPerShiftConstraint(c: Constraint): boolean {
  return c.type === 'cannot_task' || c.type === 'cannot_time' || c.type === 'only_task' || c.type === 'no_night';
}

/** Hard minimum rest after a shift of `task` for `soldier`. */
export function requiredRestAfter(task: Task, settings: Settings, soldierMinRest: number): number {
  return Math.max(task.restAfterMin ?? settings.defaultMinRestMin, soldierMinRest);
}

/** Can one soldier hold both tasks at the same time? Only a concurrent task with one inside the post. */
export function heldAlongside(a: Task, b: Task): boolean {
  if (!!a.concurrent === !!b.concurrent) return false;
  return !(a.concurrent ? b.outsidePost : a.outsidePost);
}

export function minCommanderLevel(task: Task): number {
  return task.minCommanderLevel ?? 1;
}

/** Can the given soldiers fill the task's special roles disjointly? (Hall's condition over role groups) */
export function roleCoverage(task: Task, soldiers: Soldier[], start?: Minute): { ok: boolean; missing: RoleDemand[] } {
  const demands = roleDemands(task, start);
  const missing: RoleDemand[] = [];
  for (const d of demands) {
    const n = soldiers.filter(d.accepts).length;
    if (n < d.count) missing.push(d);
  }
  if (missing.length) return { ok: false, missing };
  // Hall's condition for every subset of demand groups
  const k = demands.length;
  for (let mask = 1; mask < 1 << k; mask++) {
    let need = 0;
    const group: RoleDemand[] = [];
    for (let i = 0; i < k; i++) if (mask & (1 << i)) { need += demands[i].count; group.push(demands[i]); }
    const supply = soldiers.filter((s) => group.some((g) => g.accepts(s))).length;
    if (supply < need) return { ok: false, missing: group };
  }
  return { ok: true, missing: [] };
}

export interface RoleDemand {
  kind: 'commander' | 'driver' | 'qualification';
  tag?: string;
  /** commanders: minimum level */
  level?: number;
  count: number;
  accepts: (s: Soldier) => boolean;
}

/** Is a shift starting at `start` inside the window? Windows may cross midnight; from == to means all day. */
export function startsInWindow(w: TimeWindow, start: Minute): boolean {
  const t = minuteOfDay(start);
  const a = parseClock(w.from);
  const b = parseClock(w.to);
  if (a === b) return true;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/** Qualification requirements that apply to a shift starting at `start` (all of them when no start is given). */
export function qualificationsAt(task: Task, start?: Minute): QualificationRequirement[] {
  return (task.requiredQualifications ?? []).filter((q) => q.count > 0 && (!q.window || start === undefined || startsInWindow(q.window, start)));
}

/** Special roles a shift of `task` needs; `start` limits qualifications that have hours. */
export function roleDemands(task: Task, start?: Minute): RoleDemand[] {
  const out: RoleDemand[] = [];
  const lvl = minCommanderLevel(task);
  const senior = Math.min(task.seniorCommanders ?? 0, task.requiredCommanders);
  if (senior > 0 && lvl < 2) out.push({ kind: 'commander', level: 2, count: senior, accepts: (s) => s.commanderLevel >= 2 });
  const rest = lvl < 2 ? task.requiredCommanders - senior : task.requiredCommanders;
  if (rest > 0) out.push({ kind: 'commander', level: lvl, count: rest, accepts: (s) => s.commanderLevel >= lvl });
  if (task.requiredDrivers > 0) out.push({ kind: 'driver', count: task.requiredDrivers, accepts: (s) => s.isDriver });
  for (const q of qualificationsAt(task, start)) {
    if (q.count > 0) out.push({ kind: 'qualification', tag: q.tag, count: q.count, accepts: (s) => s.qualifications.includes(q.tag) });
  }
  return out;
}

/** Must everyone in a shift of `task` (drivers aside) come from one platoon? Only matters with 2+ non-driver seats. */
export function isOrganic(task: Task): boolean {
  return !task.mixedPlatoons && task.requiredSoldiers - task.requiredDrivers > 1;
}

/** Can the solver auto-assign this soldier at all? */
export function autoAssignable(s: Soldier, platoonAuto: Map<string, boolean>): boolean {
  return s.active && !s.reservedForDriving && (platoonAuto.get(s.platoonId) ?? true);
}

/** Night work: at least 2 hours inside the night window, on a task that is not rest-like (כרמל מוצב, ק מוצב, light). */
export function isNightWork(task: Task, from: Minute, to: Minute, settings: Settings): boolean {
  if (task.noRestAround || task.concurrent || task.light) return false;
  const night = windowOccurrences(settings.nightWindow, from, to).reduce((acc, [s, e]) => acc + Math.max(0, Math.min(e, to) - Math.max(s, from)), 0);
  return night >= 120;
}

/** Weighted load of working [from, to) on `task`: difficulty × (night minutes × nightWeight + day minutes), in hours. */
export function weightedHours(task: Task, from: Minute, to: Minute, settings: Settings): number {
  const night = windowOccurrences(settings.nightWindow, from, to).reduce(
    (acc, [s, e]) => acc + Math.max(0, Math.min(e, to) - Math.max(s, from)),
    0,
  );
  const day = to - from - night;
  return ((day + night * settings.nightWeight) * task.difficultyWeight) / 60;
}

/** Days (or fractions) the soldier is on base during [from, to). */
export function daysOnBase(blocked: BlockedInterval[] | undefined, from: Minute, to: Minute): number {
  let away = 0;
  const intervals = (blocked ?? []).filter((b) => !b.returnBuffer).map((b) => [Math.max(b.from, from), Math.min(b.to, to)] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let curS = -Infinity;
  let curE = -Infinity;
  for (const [s, e] of intervals) {
    if (s > curE) {
      if (curE > curS) away += curE - curS;
      curS = s;
      curE = e;
    } else curE = Math.max(curE, e);
  }
  if (curE > curS) away += curE - curS;
  return Math.max(0, (to - from - away) / MIN_PER_DAY);
}

export function soldierName(s: Soldier): string {
  return `${s.firstName} ${s.lastName}`.trim();
}

export function dayStartOf(date: string, settings: Settings): Minute {
  return at(date, settings.dayStart);
}

export { dateOf };
