import { publicationPeriod, withDefaults, type Soldier, type Task } from '@shavzak/scheduler';
import { describe, expect, it } from 'vitest';
import type { AppData } from './model';
import {
  addAvailability,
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
