import { buildContext, pairPartner, soldierHardMinRest, type Context } from './context';
import {
  heldAlongside,
  inDateRange,
  isOrganic,
  minCommanderLevel,
  requiredRestAfter,
  roleCoverage,
  shiftBreaksConstraint,
  soldierName,
} from './rules';
import { clockOf, formatDayMonth, formatRange, overlaps } from './time';
import type { Assignment, Constraint, Period, SchedulingData, Shift, Soldier, Task, Violation } from './types';

export interface ValidateOptions {
  /** only report problems touching shifts that start inside this period */
  period?: Pick<Period, 'from' | 'to'>;
}

interface Item {
  a: Assignment;
  shift: Shift;
  task: Task;
  from: number;
  to: number;
}

const HOURS = (min: number) => {
  const h = min / 60;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
};

/**
 * Check a schedule (auto or manual) against every rule. Pure; safe to call on every edit.
 * `shifts` must include every shift referenced by `assignments` (history too).
 */
export function validate(data: SchedulingData, shifts: Shift[], assignments: Assignment[], options: ValidateOptions = {}): Violation[] {
  const ctx = buildContext(data, shifts);
  const inScope = (s: Shift) => !options.period || (s.start >= options.period.from && s.start < options.period.to);
  const out: Violation[] = [];

  const items: Item[] = [];
  for (const a of assignments) {
    const shift = ctx.shifts.get(a.shiftId);
    if (!shift) continue;
    const task = ctx.tasks.get(shift.taskId);
    if (!task) continue;
    items.push({ a, shift, task, from: a.from ?? shift.start, to: a.to ?? shift.end });
  }
  const byShift = new Map<string, Item[]>();
  for (const it of items) {
    const l = byShift.get(it.shift.id) ?? [];
    l.push(it);
    byShift.set(it.shift.id, l);
  }

  // 1. staffing and roles per shift
  for (const shift of shifts) {
    if (!inScope(shift)) continue;
    const task = ctx.tasks.get(shift.taskId);
    if (!task) continue;
    const its = byShift.get(shift.id) ?? [];
    const len = shift.end - shift.start;
    const headcount = Math.round(its.reduce((acc, it) => acc + (it.to - it.from) / len, 0) * 100) / 100;
    const label = `${task.name} ${formatRange(shift.start, shift.end)}`;
    if (headcount < task.requiredSoldiers - 0.01)
      out.push(v('UNDERSTAFFED', 'error', `${label}: ${fmtCount(headcount)}/${task.requiredSoldiers} חיילים`, [shift.id], []));
    else if (headcount > task.requiredSoldiers + 0.01)
      out.push(v('OVERSTAFFED', 'error', `${label}: ${fmtCount(headcount)}/${task.requiredSoldiers} חיילים`, [shift.id], []));
    const soldiers = uniq(its.map((it) => it.a.soldierId)).map((id) => ctx.soldiers.get(id)).filter(Boolean) as Soldier[];
    const cov = roleCoverage(task, soldiers, shift.start);
    if (!cov.ok) {
      for (const d of cov.missing) {
        if (d.kind === 'commander')
          out.push(v('NO_COMMANDER', 'error', `${label}: חסר ${(d.level ?? 1) > 1 ? 'מפקד קצין/סמל' : 'מפקד'}`, [shift.id], []));
        else if (d.kind === 'driver') out.push(v('NO_DRIVER', 'error', `${label}: אין נהג`, [shift.id], []));
        else out.push(v('NO_QUALIFICATION', 'error', `${label}: חסר ${d.tag}`, [shift.id], []));
      }
    }
    // organic shift: one platoon, drivers aside (a manual mix is allowed, so only a warning)
    if (isOrganic(task)) {
      const platoons = uniq(its.filter((it) => it.a.role !== 'driver').map((it) => ctx.soldiers.get(it.a.soldierId)?.platoonId ?? ''));
      if (platoons.length > 1)
        out.push(v('MIXED_PLATOONS', 'warning', `${label}: חיילים מכמה מחלקות (${platoons.map((p) => ctx.platoonNames.get(p) ?? p).join(', ')})`, [shift.id], []));
    }
    // allowed platoons
    if (task.allowedPlatoons?.length) {
      for (const s of soldiers) {
        if (!task.allowedPlatoons.includes(s.platoonId))
          out.push(v('CONSTRAINT_BROKEN', 'error', `${soldierName(s)} משובץ ב${label}, אבל המשימה מיועדת רק ל${task.allowedPlatoons.map((p) => ctx.platoonNames.get(p) ?? p).join(', ')}`, [shift.id], [s.id]));
      }
    }
  }

  // 2. per soldier
  const bySoldier = new Map<string, Item[]>();
  for (const it of items) {
    const l = bySoldier.get(it.a.soldierId) ?? [];
    l.push(it);
    bySoldier.set(it.a.soldierId, l);
  }
  for (const [soldierId, list] of bySoldier) {
    const soldier = ctx.soldiers.get(soldierId);
    if (!soldier) continue;
    const name = soldierName(soldier);
    list.sort((x, y) => x.from - y.from || x.to - y.to);
    const scoped = list.filter((it) => inScope(it.shift));

    // availability
    for (const it of scoped) {
      if (!soldier.active) {
        out.push(v('UNAVAILABLE', 'error', `${name} לא פעיל, אבל משובץ ב${it.task.name} ${formatRange(it.from, it.to)}`, [it.shift.id], [soldierId]));
        continue;
      }
      const hit = (ctx.blocked.get(soldierId) ?? []).find((b) => overlaps(b.from, b.to, it.from, it.to));
      if (hit) {
        const msg = hit.returnBuffer
          ? `${name} חוזר מהבית ב-${clockOf(hit.availability.to)} ולא יכול לעלות למשמרת לפני ${clockOf(hit.to)} (${it.task.name} ${formatRange(it.from, it.to)})`
          : `${name} ${kindLabel(hit.availability.kind)} ב-${formatDayMonth(it.from)} (${it.task.name} ${formatRange(it.from, it.to)})`;
        out.push(v('UNAVAILABLE', 'error', msg, [it.shift.id], [soldierId]));
      }
      const pre = (ctx.preLeave.get(soldierId) ?? []).find((w) => overlaps(w.from, w.to, it.from, it.to));
      if (pre)
        out.push(v('PRE_LEAVE_REST', 'warning', `${name} משובץ ${clockOf(it.from)}-${clockOf(it.to)} (${it.task.name}) בלילה שלפני יציאה הביתה`, [it.shift.id], [soldierId]));
    }

    // overlaps and rest
    const minRest = soldierHardMinRest(ctx, soldierId);
    const softMinRest = (ctx.constraints.get(soldierId)?.minRest ?? []).filter((c) => !c.hard);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[j].from < list[i].to; j++) {
        if (!inScope(list[i].shift) && !inScope(list[j].shift)) continue;
        if (list[i].shift.id === list[j].shift.id) {
          out.push(v('DOUBLE_BOOKED', 'error', `${name} משובץ פעמיים ב${list[i].task.name} ${formatRange(list[i].shift.start, list[i].shift.end)}`, [list[i].shift.id], [soldierId]));
          continue;
        }
        // a concurrent task (e.g. ק מוצב) is held alongside the tasks inside the post
        if (heldAlongside(list[i].task, list[j].task)) continue;
        out.push(v('DOUBLE_BOOKED', 'error', `${name} משובץ ב${list[i].task.name} וב${list[j].task.name} באותו זמן (${formatRange(Math.max(list[i].from, list[j].from), Math.min(list[i].to, list[j].to))})`, [list[i].shift.id, list[j].shift.id], [soldierId]));
      }
      const same = (x: Item) => !!x.task.concurrent === !!list[i].task.concurrent;
      const next = list.slice(i + 1).find((x) => x.from >= list[i].to && same(x));
      if (!next) continue;
      if (!inScope(list[i].shift) && !inScope(next.shift)) continue;
      if (sameCrewBlock(list[i], next)) continue;
      // the same task straight on (a shift carried over into the next day) is one stint
      if (next.from === list[i].to && next.task.id === list[i].task.id && next.shift.carryOver) continue;
      // only consecutive items: skip if something lies between them
      const between = list.some((x) => x !== list[i] && x !== next && same(x) && x.from >= list[i].to && x.to <= next.from);
      if (between) continue;
      const gap = next.from - list[i].to;
      // no minimum rest between two light tasks
      const noRest = (list[i].task.light && next.task.light) || list[i].task.noRestAround || next.task.noRestAround;
      const taskRest = noRest ? 0 : requiredRestAfter(list[i].task, ctx.settings, 0);
      const ids = [list[i].shift.id, next.shift.id];
      if (gap < taskRest)
        out.push(v('REST_TOO_SHORT', 'warning', `${name}: ${HOURS(gap)} שעות מנוחה בלבד בין ${list[i].task.name} ל${next.task.name} (נדרש ${HOURS(taskRest)})`, ids, [soldierId]));
      else if (gap < minRest)
        out.push(v('CONSTRAINT_BROKEN', 'error', `${name}: ${HOURS(gap)} שעות מנוחה, בניגוד לאילוץ מנוחה של ${HOURS(minRest)} שעות`, ids, [soldierId]));
      for (const c of softMinRest)
        if (gap < (c.value ?? 0))
          out.push(v('SOFT_PREF_BROKEN', 'info', `העדפה של ${soldier.firstName} לא כובדה: ${HOURS(gap)} שעות מנוחה במקום ${HOURS(c.value ?? 0)}`, ids, [soldierId], c.id));
    }

    // per-shift constraints
    const cons = ctx.constraints.get(soldierId);
    if (!cons) continue;
    for (const it of scoped) {
      for (const c of cons.perShift) {
        if (!shiftBreaksConstraint(c, { ...it.shift, start: it.from, end: it.to }, ctx.settings)) continue;
        out.push(constraintViolation(c, `${name} ב${it.task.name} ${formatRange(it.from, it.to)}, בניגוד לאילוץ`, soldier, [it.shift.id]));
      }
    }
    // max shifts per day
    for (const c of cons.maxPerDay) {
      const perDay = new Map<string, Item[]>();
      for (const it of list) {
        if (!inDateRange(c, it.shift)) continue;
        if (c.taskIds?.length && !c.taskIds.includes(it.task.id)) continue;
        const l = perDay.get(it.shift.day) ?? [];
        l.push(it);
        perDay.set(it.shift.day, l);
      }
      for (const [, l] of perDay) {
        if (!l.some((it) => inScope(it.shift))) continue;
        if (l.length > (c.value ?? Infinity))
          out.push(constraintViolation(c, `${name}: ${l.length} משמרות ב-${formatDayMonth(l[0].shift.start)}, מעל המקסימום (${c.value})`, soldier, l.map((it) => it.shift.id)));
      }
    }
    // pairs (reported once, from the constraint owner)
    for (const c of cons.pairs) {
      if (c.soldierId !== soldierId) continue;
      const otherId = pairPartner(c, soldierId)!;
      const other = ctx.soldiers.get(otherId);
      const otherShifts = new Set((bySoldier.get(otherId) ?? []).map((it) => it.shift.id));
      for (const it of scoped) {
        if (!inDateRange(c, it.shift)) continue;
        const together = otherShifts.has(it.shift.id);
        if (c.type === 'pair_apart' && together)
          out.push(constraintViolation(c, `${name} ו${other ? soldierName(other) : otherId} באותה משמרת (${it.task.name} ${formatRange(it.from, it.to)}), בניגוד לאילוץ`, soldier, [it.shift.id], [otherId]));
        if (c.type === 'pair_together' && !together)
          out.push(constraintViolation(c, `${name} ב${it.task.name} ${formatRange(it.from, it.to)} בלי ${other ? soldierName(other) : otherId}`, soldier, [it.shift.id], [otherId]));
      }
    }
  }
  return out;
}

function sameCrewBlock(a: Item, b: Item): boolean {
  return !!a.task.sameCrewAllDay && a.task.id === b.task.id && a.shift.day === b.shift.day;
}

function constraintViolation(c: Constraint, text: string, s: Soldier, shiftIds: string[], extraSoldiers: string[] = []): Violation {
  if (c.hard) return v('CONSTRAINT_BROKEN', 'error', text, shiftIds, [s.id, ...extraSoldiers], c.id);
  return v('SOFT_PREF_BROKEN', 'info', `העדפה של ${s.firstName} לא כובדה: ${text.replace(', בניגוד לאילוץ', '')}`, shiftIds, [s.id, ...extraSoldiers], c.id);
}

function v(code: Violation['code'], severity: Violation['severity'], message: string, shiftIds: string[], soldierIds: string[], constraintId?: string): Violation {
  return constraintId ? { code, severity, message, shiftIds, soldierIds, constraintId } : { code, severity, message, shiftIds, soldierIds };
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'home':
    case 'leave':
      return 'בבית';
    case 'sick':
      return 'בגימלים';
    case 'course':
      return 'בקורס';
    default:
      return 'לא זמין';
  }
}

function fmtCount(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

export function countBySeverity(violations: Violation[]): Record<Violation['severity'], number> {
  const r = { error: 0, warning: 0, info: 0 };
  for (const x of violations) r[x.severity]++;
  return r;
}

export type { Context };
