import { at, importPresence, publicationPeriod, withDefaults, type Soldier, type Task } from '@shavzak/scheduler';
import { describe, expect, it } from 'vitest';
import type { AppData } from './model';
import {
  addAvailability,
  applyHistoryDay,
  applyPresence,
  assignmentsOnDay,
  applyResolvedAction,
  diffAssignments,
  removeConstraint,
  setConstraintHard,
  contextFor,
  duplicateTask,
  getOrCreateSchedule,
  manualAssign,
  moveTask,
  publish,
  removeSoldier,
  removeTask,
  runSolve,
  setNote,
  sortedTasks,
  swap,
  toggleLock,
  unassign,
  upsertTask,
} from './ops';

const soldier = (id: string, partial: Partial<Soldier> = {}): Soldier => ({
  id,
  firstName: id,
  lastName: 'בדיקה',
  platoonId: 'p1',
  commanderLevel: 0,
  isDriver: false,
  qualifications: [],
  active: true,
  ...partial,
});

const task = (id: string, partial: Partial<Task> = {}): Task => ({
  id,
  name: id,
  shiftDurationMin: 240,
  firstShiftStart: '06:00',
  requiredSoldiers: 1,
  requiredCommanders: 0,
  requiredDrivers: 0,
  showInPrint: true,
  difficultyWeight: 1,
  order: 0,
  ...partial,
});

function base(): AppData {
  return {
    platoons: [{ id: 'p1', name: 'מ-1', countInAvailability: true }],
    soldiers: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => soldier(id)),
    tasks: [task('t1', { order: 0 }), task('t2', { order: 1, name: 'שער' })],
    availability: [],
    constraints: [],
    settings: withDefaults(),
    schedules: {},
  };
}

const DAY = '2026-12-07'; // Monday
const period = (d: AppData) => publicationPeriod(DAY, d.settings);

describe('tasks', () => {
  it('appends new tasks at the end and moves them', () => {
    let d = upsertTask(base(), task('t3'));
    expect(sortedTasks(d.tasks).map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    d = moveTask(d, 't3', -1);
    expect(sortedTasks(d.tasks).map((t) => t.id)).toEqual(['t1', 't3', 't2']);
    expect(moveTask(d, 't1', -1)).toBe(d);
  });

  it('gives duplicates a unique name', () => {
    let d = duplicateTask(base(), 't1');
    d = duplicateTask(d, 't1');
    expect(d.tasks.map((t) => t.name)).toEqual(['t1', 'שער', 't1 (עותק)', 't1 (עותק 2)']);
  });

  it('disables a used task instead of deleting it', () => {
    const d = runSolve(base(), period(base())).data;
    expect(removeTask(d, 't1').tasks.find((t) => t.id === 't1')?.disabled).toBe(true);
    expect(removeTask(base(), 't1').tasks.some((t) => t.id === 't1')).toBe(false);
  });
});

describe('soldiers', () => {
  it('deletes an unused soldier with their availability, deactivates a used one', () => {
    let d = addAvailability(base(), [{ soldierId: 'a', from: 0, to: 10, kind: 'home' }]);
    d = removeSoldier(d, 'a');
    expect(d.soldiers.some((s) => s.id === 'a')).toBe(false);
    expect(d.availability).toHaveLength(0);

    const solved = runSolve(base(), period(base())).data;
    const used = Object.values(solved.schedules)[0].assignments[0].soldierId;
    expect(removeSoldier(solved, used).soldiers.find((s) => s.id === used)?.active).toBe(false);
  });
});

describe('schedules', () => {
  it('solves a period and fills every seat', () => {
    const d = base();
    const { data: out, result } = runSolve(d, period(d));
    const rec = getOrCreateSchedule(out, period(d));
    expect(result.unfilled).toHaveLength(0);
    expect(rec.assignments).toHaveLength(rec.shifts.length); // one seat per shift
    expect(rec.status).toBe('draft');
  });

  it('is deterministic for the same seed', () => {
    const d = base();
    const a = runSolve(d, period(d), 7).result.assignments.map((x) => `${x.shiftId}=${x.soldierId}`);
    const b = runSolve(d, period(d), 7).result.assignments.map((x) => `${x.shiftId}=${x.soldierId}`);
    expect(a).toEqual(b);
  });

  it('keeps manual (locked) assignments when solving again', () => {
    const d = base();
    const rec = getOrCreateSchedule(d, period(d));
    const shift = rec.shifts[0];
    let out = manualAssign(d, rec, shift.id, 'h');
    expect(out.schedules[rec.key].assignments).toEqual([expect.objectContaining({ shiftId: shift.id, soldierId: 'h', locked: true })]);
    out = runSolve(out, period(d)).data;
    expect(out.schedules[rec.key].assignments.filter((a) => a.shiftId === shift.id).map((a) => a.soldierId)).toEqual(['h']);
  });

  it('edits: lock, note, unassign, swap; any edit returns to draft', () => {
    const d = base();
    let out = publish(runSolve(d, period(d)).data, periodKeyOf(d));
    const key = periodKeyOf(d);
    expect(out.schedules[key]).toMatchObject({ status: 'published', version: 1 });

    const [x, y] = out.schedules[key].assignments;
    out = toggleLock(out, key, x.id);
    expect(find(out, key, x.id)?.locked).toBe(!x.locked);
    expect(out.schedules[key].status).toBe('draft');

    out = setNote(out, key, x.id, '  עד 18:00  ');
    expect(find(out, key, x.id)?.note).toBe('עד 18:00');
    out = setNote(out, key, x.id, '   ');
    expect(find(out, key, x.id)?.note).toBeUndefined();

    out = swap(out, key, x.id, y.id);
    const after = out.schedules[key].assignments;
    expect(after.find((a) => a.shiftId === x.shiftId)?.soldierId).toBe(y.soldierId);
    expect(after.find((a) => a.shiftId === y.shiftId)?.soldierId).toBe(x.soldierId);

    const victim = after[0];
    out = unassign(out, key, victim.id);
    expect(out.schedules[key].assignments.some((a) => a.id === victim.id)).toBe(false);

    out = publish(out, key);
    expect(out.schedules[key].version).toBe(2);
  });

  it('includes the previous day in the context for rest checks', () => {
    const d = base();
    const prev = publicationPeriod('2026-12-06', d.settings);
    const withPrev = runSolve(d, prev).data;
    const rec = getOrCreateSchedule(withPrev, period(d));
    const ctx = contextFor(withPrev, rec);
    expect(ctx.assignments.length).toBe(withPrev.schedules[prev.days.join('+')].assignments.length);
    expect(ctx.shifts.length).toBeGreaterThan(rec.shifts.length);
  });
});

function periodKeyOf(d: AppData) {
  return period(d).days.join('+');
}

function find(d: AppData, key: string, id: string) {
  return d.schedules[key].assignments.find((a) => a.id === id);
}

describe('constraints and AI actions', () => {
  it('adds an AI constraint with its source and request, toggles and removes it', () => {
    let d = applyResolvedAction(base(), { kind: 'add_constraint', constraint: { type: 'no_night', soldierId: 'a', hard: true } }, 'א לא בלילות');
    expect(d.constraints).toEqual([expect.objectContaining({ type: 'no_night', soldierId: 'a', source: 'ai', originalText: 'א לא בלילות' })]);
    const id = d.constraints[0].id;
    d = setConstraintHard(d, id, false);
    expect(d.constraints[0].hard).toBe(false);
    expect(removeConstraint(d, id).constraints).toEqual([]);
  });

  it('applies availability, task update and new task', () => {
    let d = applyResolvedAction(base(), { kind: 'set_availability', items: [{ soldierId: 'a', from: 1, to: 2, kind: 'home' }] }, 'x');
    expect(d.availability).toEqual([expect.objectContaining({ soldierId: 'a', kind: 'home' })]);
    d = applyResolvedAction(d, { kind: 'update_task', taskId: 't2', patch: { shiftDurationMin: 180, requiredSoldiers: 2 } }, 'x');
    expect(d.tasks.find((t) => t.id === 't2')).toMatchObject({ shiftDurationMin: 180, requiredSoldiers: 2, name: 'שער' });
    d = applyResolvedAction(d, { kind: 'create_task', task: { ...task('x'), name: 'עמדה מזרחית' } }, 'x');
    expect(sortedTasks(d.tasks).at(-1)).toMatchObject({ name: 'עמדה מזרחית', order: 2 });
  });

  it('replaces a soldier in a shift (locked) or swaps two assignments', () => {
    const d = runSolve(base(), period(base())).data;
    const key = periodKeyOf(d);
    const [x, y] = d.schedules[key].assignments;
    const free = d.soldiers.find((s) => !d.schedules[key].assignments.some((a) => a.shiftId === x.shiftId && a.soldierId === s.id))!;
    const replaced = applyResolvedAction(d, { kind: 'swap', aId: x.id, replaceWith: free.id }, 'x');
    expect(replaced.schedules[key].assignments.find((a) => a.shiftId === x.shiftId)).toMatchObject({ soldierId: free.id, locked: true });
    const swapped = applyResolvedAction(d, { kind: 'swap', aId: x.id, bId: y.id }, 'x');
    expect(swapped.schedules[key].assignments.find((a) => a.shiftId === x.shiftId)?.soldierId).toBe(y.soldierId);
  });

  it('diffs two versions of a schedule by soldier', () => {
    const d = runSolve(base(), period(base())).data;
    const key = periodKeyOf(d);
    const before = d.schedules[key];
    const [x] = before.assignments;
    const after = { ...before, assignments: before.assignments.map((a) => (a.id === x.id ? { ...a, soldierId: 'zz' } : a)) };
    const diff = diffAssignments(before, after);
    expect(diff).toEqual([
      { soldierId: x.soldierId, removed: [expect.objectContaining({ id: x.shiftId })], added: [] },
      { soldierId: 'zz', removed: [], added: [expect.objectContaining({ id: x.shiftId })] },
    ]);
    expect(diffAssignments(before, before)).toEqual([]);
  });
});

describe("presence report", () => {
  const report = (codes: string[]) => [
    ["מחלקה", "שם פרטי", "שם משפחה", "דמ\"ח", "12/1/26", "12/2/26", "12/3/26"],
    ["מחלקה 1", "a", "בדיקה", "חובש", ...codes],
    ["מחלקה 1", "חדש", "חדשי", "לוחם", "1", "1", "1"],
  ];
  const read = (d: AppData, codes: string[]) => importPresence(report(codes), d);

  it("adds new soldiers, marks medics and adds the not-on-base intervals", () => {
    const d0 = base();
    const d = applyPresence(d0, read(d0, ["1", "יוצא", "א"]));
    expect(d.soldiers).toHaveLength(9);
    expect(d.soldiers.find((s) => s.id === "a")!.qualifications).toEqual(["חובש"]);
    expect(d.availability.map((a) => [a.soldierId, a.from, a.to])).toEqual([["a", at("2026-12-02", "11:00"), at("2026-12-04", "00:00")]]);
  });

  it("importing again replaces the earlier report in its dates but keeps entries added by hand", () => {
    const d0 = addAvailability(base(), [{ soldierId: "a", from: at("2026-12-01", "08:00"), to: at("2026-12-01", "10:00"), kind: "other" }]);
    const d1 = applyPresence(d0, read(d0, ["1", "יוצא", "א"]));
    const d2 = applyPresence(d1, read(d1, ["1", "1", "1"]));
    expect(d2.availability.map((a) => [a.from, a.to])).toEqual([[at("2026-12-01", "08:00"), at("2026-12-01", "10:00")]]);
    expect(d2.soldiers).toHaveLength(9);
  });
});

describe("past schedule from a file", () => {
  const day = (date: string, soldierId: string) => {
    const start = at(date, "06:00");
    const shift = { id: "t1@" + start, taskId: "t1", start, end: start + 240, day: date };
    return { date, shifts: [shift], assignments: [{ id: shift.id + "#" + soldierId, shiftId: shift.id, soldierId, role: "soldier" as const, locked: true }], unknownNames: [], unknownTasks: [], missing: 0, warnings: [] };
  };

  it("saves the day as a published schedule; Friday and Saturday share one", () => {
    let d = applyHistoryDay(base(), day("2026-12-04", "a"));
    d = applyHistoryDay(d, day("2026-12-05", "b"));
    const recs = Object.values(d.schedules);
    expect(recs).toHaveLength(1);
    expect(recs[0].status).toBe("published");
    expect(recs[0].assignments.map((a) => a.soldierId).sort()).toEqual(["a", "b"]);
    expect(assignmentsOnDay(d, "2026-12-04")).toBe(1);
  });

  it("importing the same day again replaces it", () => {
    let d = applyHistoryDay(base(), day("2026-12-03", "a"));
    d = applyHistoryDay(d, day("2026-12-03", "c"));
    expect(Object.values(d.schedules)[0].assignments.map((a) => a.soldierId)).toEqual(["c"]);
  });
});

describe("a 24h shift from 14:00 after a day read from a file", () => {
  it("the next schedule holds 06:00-14:00 with the same crew", () => {
    const d0 = { ...base(), tasks: [task("rk", { shiftDurationMin: 1440, firstShiftStart: "14:00", requiredSoldiers: 2 })], soldiers: ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => soldier(id, { platoonId: id < "c" ? "p1" : "p2" })), platoons: [{ id: "p1", name: "מ-1", countInAvailability: true }, { id: "p2", name: "מ-2", countInAvailability: true }] };
    const thu = "2026-12-10";
    const sh = (from: string, to: number) => ({ id: "rk@" + from, taskId: "rk", start: at(thu, from), end: to, day: thu });
    const shifts = [sh("14:00", at(thu, "22:00")), sh("22:00", at("2026-12-11", "06:00"))];
    const assignments = shifts.flatMap((s) => ["a", "b"].map((id) => ({ id: s.id + "#" + id, shiftId: s.id, soldierId: id, role: "soldier" as const, locked: true })));
    // Friday was opened (and solved) before Thursday was read from the file
    const early = runSolve(d0, publicationPeriod("2026-12-11", d0.settings)).data;
    const d = applyHistoryDay(early, { date: thu, shifts, assignments, unknownNames: [], unknownTasks: [], missing: 0, warnings: [] });
    const fri = publicationPeriod("2026-12-11", d.settings);
    const { data: out } = runSolve(d, fri);
    const rec = getOrCreateSchedule(out, fri);
    const carry = rec.shifts.find((s) => s.start === at("2026-12-11", "06:00"))!;
    expect(carry.end).toBe(at("2026-12-11", "14:00"));
    // both carried as they were (locked), not re-picked by the solver
    expect(rec.assignments.filter((a) => a.shiftId === carry.id && a.locked).map((a) => a.soldierId).sort()).toEqual(["a", "b"]);
    // a second run keeps them
    const again = getOrCreateSchedule(runSolve(out, fri).data, fri);
    expect(again.assignments.filter((a) => a.shiftId === carry.id && a.locked).map((a) => a.soldierId).sort()).toEqual(["a", "b"]);
  });
});
