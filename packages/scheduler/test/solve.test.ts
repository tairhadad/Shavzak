import { describe, expect, it } from 'vitest';
import { publicationPeriod } from '../src/period';
import { withDefaults } from '../src/settings';
import { generateShifts } from '../src/shifts';
import { solve } from '../src/solve';
import { at } from '../src/time';
import type { Assignment, Constraint, SolveInput } from '../src/types';
import { validate } from '../src/validate';
import { HQ, data, soldier, task, team } from './helpers';

const settings = withDefaults();
const period = publicationPeriod('2026-12-02', settings);
const FAST = { seed: 7, maxIterations: 30_000, timeLimitMs: 4000 };

function input(partial: Partial<SolveInput>): SolveInput {
  return { ...data({}), period, assignments: [], ...partial };
}
const errors = (r: ReturnType<typeof solve>) => r.violations.filter((v) => v.severity === 'error');

describe('solve — synthetic', () => {
  it('fills every seat with commanders and drivers, no errors', () => {
    const soldiers = [...team(4, { commanderLevel: 1 }), ...team(3, { isDriver: true }), ...team(12)];
    const tasks = [
      task({ id: 'patrol', shiftDurationMin: 480, requiredSoldiers: 3, requiredCommanders: 1, requiredDrivers: 1 }),
      task({ id: 'gate' }),
    ];
    const r = solve(input({ soldiers, tasks }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(errors(r)).toEqual([]);
    expect(r.assignments).toHaveLength(3 * 3 + 6);
    expect(r.assignments.filter((a) => a.role === 'commander')).toHaveLength(3);
    expect(r.assignments.filter((a) => a.role === 'driver')).toHaveLength(3);
    expect(r.score.minRestMin ?? Infinity).toBeGreaterThanOrEqual(240);
  });

  it('maximises rest: with plenty of soldiers nobody works twice in a day', () => {
    const r = solve(input({ soldiers: team(10), tasks: [task({ id: 'gate' })] }), FAST);
    const per = new Map<string, number>();
    for (const a of r.assignments) per.set(a.soldierId, (per.get(a.soldierId) ?? 0) + 1);
    expect(Math.max(...per.values())).toBe(1);
  });

  it('spreads load fairly and keeps rest ≥ target when possible', () => {
    // 12 seats of 4h for 4 soldiers with 4h minimum rest: everyone works every other shift
    const r = solve(input({ soldiers: team(4), tasks: [task({ id: 'g2', requiredSoldiers: 2 })] }), FAST);
    expect(errors(r)).toEqual([]);
    const per = new Map<string, number>();
    for (const a of r.assignments) per.set(a.soldierId, (per.get(a.soldierId) ?? 0) + 1);
    expect([...per.values()].sort()).toEqual([3, 3, 3, 3]);
    expect(r.score.minRestMin).toBe(240);
  });

  it('is deterministic for a seed', () => {
    const inp = input({ soldiers: team(14), tasks: [task({ id: 'a', requiredSoldiers: 2 }), task({ id: 'b', shiftDurationMin: 480 })] });
    const opts = { seed: 42, maxIterations: 5_000, timeLimitMs: 60_000 };
    const ids = (r: ReturnType<typeof solve>) => r.assignments.map((a) => a.id).sort();
    expect(ids(solve(inp, opts))).toEqual(ids(solve(inp, opts)));
  });

  it('never assigns HQ platoons, inactive or unavailable soldiers', () => {
    const hq = soldier({ id: 'hq1', platoonId: HQ.id });
    const off = soldier({ id: 'off', active: false });
    const home = soldier({ id: 'home' });
    const rest = team(6);
    const r = solve(
      input({
        soldiers: [hq, off, home, ...rest],
        tasks: [task({ id: 'gate' })],
        availability: [{ id: 'h', soldierId: 'home', kind: 'home', from: at('2026-12-01', '11:00'), to: at('2026-12-04', '11:00') }],
      }),
      FAST,
    );
    expect(errors(r)).toEqual([]);
    const used = new Set(r.assignments.map((a) => a.soldierId));
    expect(used.has('hq1') || used.has('off') || used.has('home')).toBe(false);
  });

  it('respects the return rule: back at 11:00, first shift not before 14:00', () => {
    const back = soldier({ id: 'back' });
    const r = solve(
      input({
        soldiers: [back],
        tasks: [task({ id: 'gate' })],
        availability: [{ id: 'h', soldierId: 'back', kind: 'home', from: at('2026-11-29', '11:00'), to: at('2026-12-02', '11:00') }],
      }),
      FAST,
    );
    const starts = r.assignments.map((a) => r.shifts.find((s) => s.id === a.shiftId)!.start);
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(at('2026-12-02', '14:00'));
    expect(errors(r).filter((v) => v.code === 'UNAVAILABLE')).toEqual([]);
  });

  it('gives a quiet night before leaving home when possible', () => {
    const leaver = soldier({ id: 'leaver' });
    const others = team(3);
    const p = publicationPeriod('2026-12-02', settings);
    const leave = { id: 'l', soldierId: 'leaver', kind: 'home' as const, from: at('2026-12-03', '11:00'), to: at('2026-12-06', '11:00') };
    const r = solve(input({ period: p, soldiers: [leaver, ...others], tasks: [task({ id: 'gate' })], availability: [leave] }), FAST);
    expect(r.violations.filter((v) => v.code === 'PRE_LEAVE_REST')).toEqual([]);
    // only the leaver available → the rule is broken and reported as a warning
    const r2 = solve(input({ period: p, soldiers: [leaver], tasks: [task({ id: 'night', activeWindow: { from: '02:00', to: '06:00' } })], availability: [leave] }), FAST);
    const w = r2.violations.filter((v) => v.code === 'PRE_LEAVE_REST');
    expect(w).toHaveLength(1);
    expect(w[0].severity).toBe('warning');
  });

  it('keeps locked assignments and fills around them', () => {
    const soldiers = team(8);
    const tasks = [task({ id: 'gate' })];
    const shifts = generateShifts(tasks, period.from, period.to, settings);
    const locked: Assignment = { id: 'L', shiftId: shifts[2].id, soldierId: soldiers[0].id, role: 'soldier', locked: true };
    const r = solve(input({ soldiers, tasks, assignments: [locked] }), FAST);
    expect(r.assignments).toContainEqual(locked);
    expect(r.assignments.filter((a) => a.shiftId === shifts[2].id)).toHaveLength(1);
    expect(errors(r)).toEqual([]);
  });

  it('honours hard constraints and sameCrewAllDay', () => {
    const soldiers = team(16);
    const c: Constraint = { id: 'c', soldierId: soldiers[0].id, type: 'cannot_task', taskIds: ['gate'], hard: true, source: 'manual' };
    const tasks = [task({ id: 'gate' }), task({ id: 'carmel', shiftDurationMin: 480, requiredSoldiers: 4, sameCrewAllDay: true })];
    const r = solve(input({ soldiers, tasks, constraints: [c] }), FAST);
    expect(errors(r)).toEqual([]);
    expect(r.assignments.some((a) => a.soldierId === soldiers[0].id && a.shiftId.startsWith('gate'))).toBe(false);
    const crews = ['06:00', '14:00', '22:00'].map((t) =>
      r.assignments.filter((a) => a.shiftId === `carmel@2026-12-02T${t}` || a.shiftId === `carmel@2026-12-03T${t}`).map((a) => a.soldierId).sort().join(),
    );
    expect(new Set(crews).size).toBe(1);
  });

  it('pair_apart is respected', () => {
    const soldiers = team(6);
    const c: Constraint = { id: 'p', soldierId: soldiers[0].id, otherSoldierId: soldiers[1].id, type: 'pair_apart', hard: true, source: 'ai' };
    const r = solve(input({ soldiers, tasks: [task({ id: 't', requiredSoldiers: 2 })], constraints: [c] }), FAST);
    expect(errors(r)).toEqual([]);
  });

  it('uses history: rest is counted from the last shift of the previous schedule', () => {
    const soldiers = team(2);
    const tasks = [task({ id: 'gate', activeWindow: { from: '06:00', to: '10:00' } })];
    const prevShifts = generateShifts(tasks, at('2026-12-01', '06:00'), period.from, settings);
    const late = task({ id: 'late', shiftDurationMin: 240, firstShiftStart: '02:00', activeWindow: { from: '02:00', to: '06:00' } });
    const lateShift = generateShifts([late], at('2026-12-01', '06:00'), period.from, settings);
    const hist: Assignment[] = [{ id: 'h', shiftId: lateShift[0].id, soldierId: soldiers[0].id, role: 'soldier', locked: true }];
    const r = solve(input({ soldiers, tasks: [...tasks, late], historyShifts: [...prevShifts, ...lateShift], assignments: hist }), FAST);
    // soldier 0 finished at 06:00 → must not take the 06:00 gate (needs 4h rest)
    const gate06 = r.assignments.find((a) => a.shiftId === 'gate@2026-12-02T06:00')!;
    expect(gate06.soldierId).toBe(soldiers[1].id);
  });

  it('reports exactly what blocks an infeasible shift instead of inventing a solution', () => {
    const cmds = team(1, { commanderLevel: 1 });
    const soldiers = [...cmds, ...team(6)];
    const tasks = [task({ id: 'tena', name: 'תאנה', requiredSoldiers: 3, requiredCommanders: 1 })];
    const r = solve(input({ soldiers, tasks }), FAST);
    expect(r.unfilled.length).toBeGreaterThan(0);
    expect(r.unfilled[0].kind).toBe('commander');
    expect(r.unfilled[0].message).toMatch(/תאנה: חסר מפקד\. מתוך 1 מפקדים: .*(במנוחת חובה|משובצים במשימה אחרת)/);
    // whatever was assigned is still legal (apart from the missing seats)
    expect(errors(r).every((v) => v.code === 'UNDERSTAFFED' || v.code === 'NO_COMMANDER')).toBe(true);
    // validate agrees with the solver's own view
    expect(validate(input({ soldiers, tasks }), r.shifts, r.assignments).filter((v) => v.code === 'NO_COMMANDER').length).toBe(r.unfilled.length);
  });
});

describe('solve — task variety across days', () => {
  const yesterday = publicationPeriod('2026-12-01', settings);
  const tasks = [task({ id: 'gate' }), task({ id: 'tower' })];
  const soldiers = team(12);

  /** Day 1: who did which task. Returns history for day 2. */
  function dayOne(extra: Partial<SolveInput> = {}) {
    const r = solve(input({ soldiers, tasks, period: yesterday, ...extra }), FAST);
    const shifts = new Map(r.shifts.map((s) => [s.id, s]));
    const taskOf = new Map(r.assignments.map((a) => [a.soldierId, shifts.get(a.shiftId)!.taskId]));
    return { r, taskOf, history: { historyShifts: r.shifts, assignments: r.assignments.map((a) => ({ ...a, locked: true })) } };
  }
  const tasksToday = (r: ReturnType<typeof solve>) => {
    const shifts = new Map(r.shifts.map((s) => [s.id, s]));
    return new Map(r.assignments.map((a) => [a.soldierId, shifts.get(a.shiftId)!.taskId]));
  };

  it('rotates soldiers to a different task than yesterday', () => {
    const one = dayOne();
    const r = solve(input({ soldiers, tasks, ...one.history }), FAST);
    const today = tasksToday(r);
    const same = [...today].filter(([id, t]) => one.taskOf.get(id) === t);
    expect(r.unfilled).toEqual([]);
    expect(same).toEqual([]);
    expect(r.score.repeats).toBe(0);
  });

  it('keeps a soldier fixed to one task (only_task) off every other task', () => {
    // one spare soldier: with the cook fixed to gate, 12 would force someone to repeat
    const crew = [...soldiers, ...team(1)];
    const cook = crew[0].id;
    const constraints: Constraint[] = [{ id: 'c1', type: 'only_task', soldierId: cook, taskIds: ['gate'], hard: true, source: 'manual' }];
    const one = dayOne({ constraints, soldiers: crew });
    expect(one.taskOf.get(cook)).toBe('gate');
    const r = solve(input({ soldiers: crew, tasks, constraints, ...one.history }), FAST);
    // on gate or resting (night balance may give a spare soldier the day), never on another task
    expect([undefined, 'gate']).toContain(tasksToday(r).get(cook));
    expect(r.score.repeats).toBe(0); // the fixed soldier's repeat is not counted
  });
});

describe('solve — qualification needed only at some hours', () => {
  const medicNight = task({
    id: 'patrol',
    shiftDurationMin: 480,
    requiredSoldiers: 2,
    requiredQualifications: [{ tag: 'חובש', count: 1, window: { from: '22:00', to: '06:00' } }],
  });
  const medic = soldier({ id: 'medic', qualifications: ['חובש'] });
  const soldiers = [medic, ...team(8)];

  it('puts the medic on the night shift and does not demand one by day', () => {
    const r = solve(input({ soldiers, tasks: [medicNight] }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(errors(r)).toEqual([]);
    const night = r.shifts.find((s) => s.start === at('2026-12-02', '22:00'))!;
    expect(r.assignments.filter((a) => a.shiftId === night.id).map((a) => a.soldierId)).toContain('medic');
  });

  it('validation flags a night shift without a medic, not a day shift', () => {
    const shifts = generateShifts([medicNight], period.from, period.to, settings);
    const others = soldiers.slice(1);
    const assignments: Assignment[] = shifts.flatMap((s, i) =>
      [others[2 * i], others[2 * i + 1]].map((x) => ({ id: `${s.id}#${x.id}`, shiftId: s.id, soldierId: x.id, role: 'soldier' as const, locked: false })),
    );
    const v = validate({ ...data({}), soldiers, tasks: [medicNight] }, shifts, assignments).filter((x) => x.code === 'NO_QUALIFICATION');
    expect(v).toHaveLength(1);
    expect(v[0].shiftIds).toEqual([shifts.find((s) => s.start === at('2026-12-02', '22:00'))!.id]);
  });
});
