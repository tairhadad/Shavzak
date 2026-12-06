/**
 * Helpers for manual editing of a schedule.
 */
import { buildContext } from './context';
import { minCommanderLevel, roleDemands, soldierName } from './rules';
import type { Assignment, Role, SchedulingData, Shift, Soldier, Violation } from './types';
import { validate } from './validate';

export interface CellCandidate {
  soldier: Soldier;
  /** true when assigning breaks nothing */
  ok: boolean;
  /** why assigning would break a rule (error/warning messages) */
  reasons: string[];
  /** minutes since the end of the soldier's previous shift (null = no earlier shift) */
  restBeforeMin: number | null;
  alreadyInShift: boolean;
}

const IGNORED_FOR_CANDIDATE = new Set(['UNDERSTAFFED', 'OVERSTAFFED', 'NO_COMMANDER', 'NO_DRIVER', 'NO_QUALIFICATION']);

function key(v: Violation): string {
  return `${v.code}|${v.message}`;
}

/**
 * All active soldiers for a cell, best first: legal ones sorted by rest since their last
 * shift (most rested first), then the ones that would break a rule, with the reason.
 * `shifts` / `assignments` must include history so that rest is computed correctly.
 */
export function cellCandidates(data: SchedulingData, shifts: Shift[], assignments: Assignment[], shiftId: string): CellCandidate[] {
  const ctx = buildContext(data, shifts);
  const shift = ctx.shifts.get(shiftId);
  if (!shift) return [];
  const scope = { period: { from: shift.start - 3 * 24 * 60, to: shift.start + 3 * 24 * 60 } };
  const base = new Set(validate(data, shifts, assignments, scope).map(key));
  const inShift = new Set(assignments.filter((a) => a.shiftId === shiftId).map((a) => a.soldierId));

  const out: CellCandidate[] = [];
  for (const s of data.soldiers) {
    if (!s.active) continue;
    let restBeforeMin: number | null = null;
    for (const a of assignments) {
      if (a.soldierId !== s.id || a.shiftId === shiftId) continue;
      const sh = ctx.shifts.get(a.shiftId);
      if (!sh) continue;
      const end = a.to ?? sh.end;
      if (end <= shift.start) restBeforeMin = restBeforeMin === null ? shift.start - end : Math.min(restBeforeMin, shift.start - end);
    }
    if (inShift.has(s.id)) {
      out.push({ soldier: s, ok: true, reasons: [], restBeforeMin, alreadyInShift: true });
      continue;
    }
    const extra: Assignment = { id: '__candidate__', shiftId, soldierId: s.id, role: 'soldier', locked: true };
    const reasons = validate(data, shifts, [...assignments, extra], scope)
      .filter((v) => !base.has(key(v)) && v.soldierIds.includes(s.id) && !IGNORED_FOR_CANDIDATE.has(v.code) && v.severity !== 'info')
      .map((v) => v.message);
    out.push({ soldier: s, ok: reasons.length === 0, reasons, restBeforeMin, alreadyInShift: false });
  }
  const restKey = (c: CellCandidate) => (c.restBeforeMin === null ? Infinity : c.restBeforeMin);
  out.sort(
    (a, b) =>
      Number(b.alreadyInShift) - Number(a.alreadyInShift) ||
      Number(b.ok) - Number(a.ok) ||
      restKey(b) - restKey(a) ||
      soldierName(a.soldier).localeCompare(soldierName(b.soldier), 'he'),
  );
  return out;
}

/** The role a soldier should get in a shift, given who is already there. */
export function roleFor(data: SchedulingData, shift: Shift, soldier: Soldier, assignments: Assignment[]): Role {
  const task = data.tasks.find((t) => t.id === shift.taskId);
  if (!task) return 'soldier';
  const others = assignments.filter((a) => a.shiftId === shift.id && a.soldierId !== soldier.id);
  for (const d of roleDemands(task, shift.start)) {
    if (d.kind === 'qualification' || !d.accepts(soldier)) continue;
    const have = others.filter((a) => a.role === d.kind).length;
    if (have < d.count) return d.kind;
  }
  if (soldier.commanderLevel >= minCommanderLevel(task) && task.requiredCommanders > 0) {
    const have = others.filter((a) => a.role === 'commander').length;
    if (have < task.requiredCommanders) return 'commander';
  }
  return 'soldier';
}

/** Assign a soldier to a shift by hand (locked). */
export function assignManually(data: SchedulingData, shifts: Shift[], assignments: Assignment[], shiftId: string, soldierId: string): Assignment[] {
  if (assignments.some((a) => a.shiftId === shiftId && a.soldierId === soldierId)) return assignments;
  const shift = shifts.find((s) => s.id === shiftId);
  const soldier = data.soldiers.find((s) => s.id === soldierId);
  if (!shift || !soldier) return assignments;
  const role = roleFor(data, shift, soldier, assignments);
  return [...assignments, { id: `${shiftId}#${soldierId}`, shiftId, soldierId, role, locked: true }];
}

/** Swap two assigned soldiers between their shifts; both become locked. */
export function swapAssignments(assignments: Assignment[], aId: string, bId: string): Assignment[] {
  const a = assignments.find((x) => x.id === aId);
  const b = assignments.find((x) => x.id === bId);
  if (!a || !b || a === b) return assignments;
  if (a.shiftId === b.shiftId) return assignments;
  return assignments.map((x) => {
    if (x.id === a.id) return { ...x, id: `${a.shiftId}#${b.soldierId}`, soldierId: b.soldierId, locked: true };
    if (x.id === b.id) return { ...x, id: `${b.shiftId}#${a.soldierId}`, soldierId: a.soldierId, locked: true };
    return x;
  });
}
