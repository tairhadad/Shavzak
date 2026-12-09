import { describe, expect, it } from 'vitest';
import { publicationPeriod } from '../src/period';
import { withDefaults } from '../src/settings';
import { generateShifts } from '../src/shifts';
import { solve } from '../src/solve';
import { addDays, at } from '../src/time';
import type { Assignment, Platoon, SolveInput, SolveResult } from '../src/types';
import { validate } from '../src/validate';
import { data, soldier, task, team } from './helpers';

const DAY = '2026-12-02';
const settings = withDefaults();
const period = publicationPeriod(DAY, settings);
const FAST = { seed: 3, maxIterations: 30_000, timeLimitMs: 4000 };
const A: Platoon = { id: 'pa', name: 'מ-1', countInAvailability: true };
const B: Platoon = { id: 'pb', name: 'מ-2', countInAvailability: true };
const DRV: Platoon = { id: 'drv', name: 'נהגים', countInAvailability: true };

function input(partial: Partial<SolveInput>): SolveInput {
  return { ...data({ platoons: [A, B, DRV] }), period, assignments: [], ...partial };
}

/** platoons of the non-driver soldiers per shift */
function crews(r: SolveResult, soldiers: { id: string; platoonId: string }[]): string[][] {
  const by = new Map<string, Set<string>>();
  for (const a of r.assignments) {
    if (a.role === 'driver') continue;
    const set = by.get(a.shiftId) ?? new Set<string>();
    set.add(soldiers.find((s) => s.id === a.soldierId)!.platoonId);
    by.set(a.shiftId, set);
  }
  return [...by.values()].map((s) => [...s]);
}

describe('organic shifts — one platoon per shift', () => {
  it('fills each shift from one platoon; drivers come from anywhere', () => {
    const soldiers = [
      ...team(2, { platoonId: 'pa', commanderLevel: 1 }),
      ...team(6, { platoonId: 'pa' }),
      ...team(2, { platoonId: 'pb', commanderLevel: 1 }),
      ...team(6, { platoonId: 'pb' }),
      ...team(3, { platoonId: 'drv', isDriver: true }),
    ];
    const tasks = [task({ id: 'patrol', shiftDurationMin: 480, requiredSoldiers: 4, requiredCommanders: 1, requiredDrivers: 1 })];
    const r = solve(input({ soldiers, tasks }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(crews(r, soldiers).every((ps) => ps.length === 1)).toBe(true);
    expect(r.assignments.filter((a) => a.role === 'driver').every((a) => a.soldierId.length > 0)).toBe(true);
    expect(r.violations.filter((v) => v.code === 'MIXED_PLATOONS')).toEqual([]);
  });

  it('leaves the seat empty, with the reason, rather than mixing platoons', () => {
    const soldiers = [...team(3, { platoonId: 'pa' }), ...team(3, { platoonId: 'pb' })];
    const tasks = [task({ id: 'post', shiftDurationMin: 1440, requiredSoldiers: 4 })];
    const r = solve(input({ soldiers, tasks }), FAST);
    expect(r.unfilled).toHaveLength(1);
    expect(r.unfilled[0].message).toContain('3 פנויים ממחלקה אחרת (המשמרת אורגנית)');
    expect(crews(r, soldiers)).toEqual([[expect.any(String)]]);
    // the same task with "mixed platoons" allowed is filled
    const mixed = solve(input({ soldiers, tasks: [{ ...tasks[0], mixedPlatoons: true }] }), FAST);
    expect(mixed.unfilled).toEqual([]);
  });

  it('a manual mix is allowed but flagged', () => {
    const soldiers = [soldier({ id: 'x', platoonId: 'pa' }), soldier({ id: 'y', platoonId: 'pb' })];
    const tasks = [task({ id: 'post', shiftDurationMin: 1440, requiredSoldiers: 2 })];
    const shifts = generateShifts(tasks, period.from, period.to, settings);
    const assignments: Assignment[] = ['x', 'y'].map((id) => ({ id: `${shifts[0].id}#${id}`, shiftId: shifts[0].id, soldierId: id, role: 'soldier', locked: true }));
    const v = validate(data({ platoons: [A, B], soldiers, tasks }), shifts, assignments);
    expect(v.filter((x) => x.code === 'MIXED_PLATOONS').map((x) => [x.severity, x.message])).toEqual([['warning', 'post 02/12 06:00-06:00: חיילים מכמה מחלקות (מ-1, מ-2)']]);
  });

  it('notes when the platoon that held the task could not, and who took it', () => {
    const prev = addDays(DAY, -1);
    const held = team(3, { platoonId: 'pa' });
    const homeA = team(2, { platoonId: 'pa' });
    const soldiers = [...held, ...homeA, soldier({ platoonId: 'pa' }), ...team(4, { platoonId: 'pb' })];
    const tasks = [task({ id: 'post', name: 'עמדה', shiftDurationMin: 1440, requiredSoldiers: 3 })];
    const historyShifts = generateShifts(tasks, at(prev, '06:00'), at(DAY, '06:00'), settings);
    const assignments: Assignment[] = held.map((s) => ({ id: `${historyShifts[0].id}#${s.id}`, shiftId: historyShifts[0].id, soldierId: s.id, role: 'soldier', locked: true }));
    const availability = homeA.map((s) => ({ id: `h-${s.id}`, soldierId: s.id, kind: 'home' as const, from: at(DAY, '00:00'), to: at(addDays(DAY, 2), '00:00') }));
    const r = solve(input({ soldiers, tasks, availability, assignments, historyShifts }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(r.notes.filter((n) => n.text.includes('תופסת'))).toEqual([{ day: DAY, text: '02/12 06:00-06:00, עמדה: מ-1 לא יכלה לתפוס (יש לה 1 פנויים מתוך 3), ולכן מ-2 תופסת' }]);
  });
});

describe('daily hours — over the limit is noted and made up for the next day', () => {
  const tasks = [
    task({ id: 'long', name: 'ארוכה', shiftDurationMin: 720, firstShiftStart: '06:00', activeWindow: { from: '06:00', to: '18:00' } }),
    task({ id: 'short', name: 'קצרה', shiftDurationMin: 240, firstShiftStart: '18:00', activeWindow: { from: '18:00', to: '22:00' } }),
  ];

  it('the one who worked 12 hours yesterday gets the short shift today; the long one is noted', () => {
    const a = soldier({ id: 'a', firstName: 'אבי', lastName: 'כהן', platoonId: 'pa' });
    const b = soldier({ id: 'b', firstName: 'בני', lastName: 'לוי', platoonId: 'pa' });
    const prev = addDays(DAY, -1);
    const historyShifts = generateShifts(tasks, at(prev, '06:00'), at(DAY, '06:00'), settings).filter((s) => s.taskId === 'long');
    const assignments: Assignment[] = [{ id: 'h#a', shiftId: historyShifts[0].id, soldierId: 'a', role: 'soldier', locked: true }];
    // fairness off: only the daily limit decides
    const s = withDefaults({ weights: { ...settings.weights, fairness: 0 } });
    const r = solve(input({ soldiers: [a, b], tasks, settings: s, assignments, historyShifts }), FAST);
    const who = (taskId: string) => r.assignments.find((x) => x.shiftId.startsWith(`task:${taskId}`) || x.shiftId.startsWith(taskId))!.soldierId;
    expect(who('long')).toBe('b');
    expect(who('short')).toBe('a');
    expect(r.notes).toEqual([{ day: DAY, text: 'בני לוי: 12 שעות ב-02/12 (מעל 8). לפצות ביום שאחרי' }]);
    expect(r.score.overtime).toBe(4);
  });

  it('a limit of 0 turns it off', () => {
    const s = withDefaults({ dailyLimitMin: 0 });
    const r = solve(input({ soldiers: [soldier({ platoonId: 'pa' })], tasks, settings: s }), FAST);
    expect(r.notes).toEqual([]);
    expect(r.score.overtime).toBe(0);
  });

  it('settings saved before the limit existed get the default', () => {
    const { dailyLimitMin: _, ...old } = settings;
    const r = solve(input({ soldiers: [soldier({ firstName: 'דן', lastName: 'רז', platoonId: 'pa' })], tasks: [tasks[0]], settings: old as typeof settings }), FAST);
    expect(r.notes.map((n) => n.text)).toEqual(['דן רז: 12 שעות ב-02/12 (מעל 8). לפצות ביום שאחרי']);
  });
});
