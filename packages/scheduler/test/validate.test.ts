import { describe, expect, it } from 'vitest';
import { withDefaults } from '../src/settings';
import { generateShifts } from '../src/shifts';
import { at } from '../src/time';
import type { Assignment, Constraint, Shift } from '../src/types';
import { validate } from '../src/validate';
import { data, soldier, task } from './helpers';

const settings = withDefaults();
const from = at('2026-12-02', '06:00');
const to = at('2026-12-03', '06:00');

function asg(shift: Shift, soldierId: string, extra: Partial<Assignment> = {}): Assignment {
  return { id: `${shift.id}#${soldierId}`, shiftId: shift.id, soldierId, role: 'soldier', locked: true, ...extra };
}
/** validate, keeping only problems of shifts that have assignments */
function check(...args: Parameters<typeof validate>) {
  const used = new Set(args[2].map((a) => a.shiftId));
  return validate(...args).filter((v) => v.shiftIds.some((id) => used.has(id)));
}
const codes = (vs: { code: string }[]) => vs.map((v) => v.code).sort();

describe('validate', () => {
  const cmd = soldier({ id: 'cmd', firstName: 'רועי', lastName: 'מזר', commanderLevel: 1 });
  const drv = soldier({ id: 'drv', firstName: 'דמיטרי', lastName: 'נהג', isDriver: true });
  const a = soldier({ id: 'a', firstName: 'שגיא', lastName: 'מארק' });
  const b = soldier({ id: 'b', firstName: 'שמעון', lastName: 'כהן' });
  const patrol = task({ id: 'patrol', name: 'סיור', shiftDurationMin: 480, requiredSoldiers: 3, requiredCommanders: 1, requiredDrivers: 1 });
  const gate = task({ id: 'gate', name: 'ש.ג.' });
  const tasks = [patrol, gate];
  const shifts = generateShifts(tasks, from, to, settings);
  const p0 = shifts.find((s) => s.taskId === 'patrol')!; // 06-14
  const g = (hh: string) => shifts.find((s) => s.taskId === 'gate' && s.id.endsWith(hh))!;
  const base = data({ soldiers: [cmd, drv, a, b], tasks });

  it('a correct shift has no violations', () => {
    const vs = check(base, shifts, [asg(p0, 'cmd'), asg(p0, 'drv'), asg(p0, 'a')], { period: { from: p0.start, to: p0.start + 1 } });
    expect(vs).toEqual([]);
  });

  it('understaffed / overstaffed / no commander / no driver', () => {
    const scope = { period: { from: p0.start, to: p0.start + 1 } };
    expect(codes(check(base, shifts, [asg(p0, 'a'), asg(p0, 'b')], scope))).toEqual(['NO_COMMANDER', 'NO_DRIVER', 'UNDERSTAFFED']);
    const over = check(base, shifts, [asg(p0, 'cmd'), asg(p0, 'drv'), asg(p0, 'a'), asg(p0, 'b')], scope);
    expect(codes(over)).toEqual(['OVERSTAFFED']);
    expect(over[0].message).toBe('סיור 02/12 06:00-14:00: 4/3 חיילים');
  });

  it('a commander who is also the only driver cannot fill both roles', () => {
    const both = soldier({ id: 'both', commanderLevel: 1, isDriver: true });
    const d = data({ soldiers: [both, a, b], tasks });
    const vs = check(d, shifts, [asg(p0, 'both'), asg(p0, 'a'), asg(p0, 'b')], { period: { from: p0.start, to: p0.start + 1 } });
    expect(vs.some((v) => v.code === 'NO_COMMANDER' || v.code === 'NO_DRIVER')).toBe(true);
  });

  it('double booking and short rest', () => {
    const vs = check(base, shifts, [asg(p0, 'a'), asg(g('T10:00'), 'a'), asg(g('T18:00'), 'a')]);
    expect(vs.filter((v) => v.code === 'DOUBLE_BOOKED')).toHaveLength(1);
    // 14:00 → 18:00 is exactly the default 4h minimum
    expect(vs.filter((v) => v.code === 'REST_TOO_SHORT')).toEqual([]);
    const v2 = check(base, shifts, [asg(g('T10:00'), 'a'), asg(g('T14:00'), 'a')]);
    expect(v2.map((v) => [v.code, v.severity])).toEqual([['REST_TOO_SHORT', 'warning']]);
  });

  it('rest shorter than the minimum is a warning', () => {
    const t8 = task({ id: 'x', name: 'כרמל', shiftDurationMin: 480, restAfterMin: 480 });
    const sh = generateShifts([t8, gate], from, to, settings);
    const x0 = sh.find((s) => s.taskId === 'x')!; // 06-14
    const gate18 = sh.find((s) => s.taskId === 'gate' && s.id.endsWith('T18:00'))!;
    const vs = check(data({ soldiers: [a], tasks: [t8, gate] }), sh, [asg(x0, 'a'), asg(gate18, 'a')]);
    const r = vs.find((v) => v.code === 'REST_TOO_SHORT')!;
    expect(r.message).toBe('שגיא מארק: 4 שעות מנוחה בלבד בין כרמל לש.ג. (נדרש 8)');
  });

  it('same-crew block needs no rest between its shifts', () => {
    const t = task({ id: 'c', name: 'כרמל רכוב', shiftDurationMin: 480, sameCrewAllDay: true });
    const sh = generateShifts([t], from, to, settings);
    const vs = check(data({ soldiers: [a], tasks: [t] }), sh, sh.map((s) => asg(s, 'a')));
    expect(vs).toEqual([]);
  });

  it('unavailable, and the return-from-home rule (first shift from 14:00)', () => {
    const home = { id: 'h', soldierId: 'b', kind: 'home' as const, from: at('2026-11-30', '11:00'), to: at('2026-12-02', '11:00') };
    const d = data({ soldiers: [a, b], tasks, availability: [home] });
    const v1 = check(d, shifts, [asg(g('T10:00'), 'b')]);
    expect(v1.find((v) => v.code === 'UNAVAILABLE')!.message).toContain('בבית');
    const v2 = check(d, shifts, [asg(g('T14:00'), 'b')]).filter((v) => v.code === 'UNAVAILABLE');
    expect(v2).toEqual([]);
    const late = { ...home, to: at('2026-12-02', '09:00') }; // returns 09:00 → earliest 12:00
    const v3 = check(data({ soldiers: [b], tasks, availability: [late] }), shifts, [asg(g('T10:00'), 'b')]);
    expect(v3.find((v) => v.code === 'UNAVAILABLE')!.message).toContain('חוזר מהבית');
  });

  it('leaving home at 11:00: a shift ending after 11:00 is forbidden, the night before warns', () => {
    const leave = { id: 'l', soldierId: 'b', kind: 'home' as const, from: at('2026-12-03', '11:00'), to: at('2026-12-05', '11:00') };
    const ext = generateShifts([gate], from, at('2026-12-04', '06:00'), settings);
    const d = data({ soldiers: [b], tasks: [gate], availability: [leave] });
    const s = (id: string) => ext.find((x) => x.id === `gate@${id}`)!;
    expect(codes(check(d, ext, [asg(s('2026-12-03T02:00'), 'b')]))).toEqual(['PRE_LEAVE_REST']);
    expect(codes(check(d, ext, [asg(s('2026-12-02T22:00'), 'b')]))).toEqual([]);
    expect(codes(check(d, ext, [asg(s('2026-12-03T06:00'), 'b')]))).toEqual([]);
    expect(codes(check(d, ext, [asg(s('2026-12-03T10:00'), 'b')]))).toEqual(['UNAVAILABLE']);
  });

  it('hard constraint broken is an error, soft one is info', () => {
    const c: Constraint = {
      id: 'c1', soldierId: 'b', type: 'cannot_task', taskIds: ['gate'], timeWindow: { from: '02:00', to: '06:00' },
      dateRange: { from: '2026-12-02', to: '2026-12-02' }, hard: true, source: 'manual',
    };
    const vs = check(data({ soldiers: [b], tasks, constraints: [c] }), shifts, [asg(g('T02:00'), 'b')]);
    expect(vs.find((v) => v.code === 'CONSTRAINT_BROKEN')!.message).toBe('שמעון כהן בש.ג. 03/12 02:00-06:00, בניגוד לאילוץ');
    const soft = check(data({ soldiers: [b], tasks, constraints: [{ ...c, hard: false }] }), shifts, [asg(g('T02:00'), 'b')]);
    expect(soft.find((v) => v.code === 'SOFT_PREF_BROKEN')!.severity).toBe('info');
    // outside the window: fine
    expect(check(data({ soldiers: [b], tasks, constraints: [c] }), shifts, [asg(g('T22:00'), 'b')]).filter((v) => v.code === 'CONSTRAINT_BROKEN')).toEqual([]);
  });

  it('group constraint: commanders do not do kitchen duty', () => {
    const kitchen = task({ id: 'k', name: 'תורן מטבח', shiftDurationMin: 1440 });
    const sh = generateShifts([kitchen], from, to, settings);
    const c: Constraint = { id: 'c2', minCommanderLevel: 1, type: 'cannot_task', taskIds: ['k'], hard: true, source: 'ai' };
    const d = data({ soldiers: [cmd, a], tasks: [kitchen], constraints: [c] });
    expect(codes(check(d, sh, [asg(sh[0], 'cmd')]))).toEqual(['CONSTRAINT_BROKEN']);
    expect(codes(check(d, sh, [asg(sh[0], 'a')]))).toEqual([]);
  });

  it('pair apart, max shifts per day, allowed platoons', () => {
    const two = task({ id: 't2', name: 'תאנה', requiredSoldiers: 2 });
    const sh = generateShifts([two], from, to, settings);
    const apart: Constraint = { id: 'pa', soldierId: 'a', otherSoldierId: 'b', type: 'pair_apart', hard: true, source: 'manual' };
    const vs = check(data({ soldiers: [a, b], tasks: [two], constraints: [apart] }), sh, [asg(sh[0], 'a'), asg(sh[0], 'b')]);
    expect(codes(vs)).toEqual(['CONSTRAINT_BROKEN']);

    const max: Constraint = { id: 'mx', soldierId: 'a', type: 'max_shifts_per_day', value: 1, hard: true, source: 'manual' };
    const v2 = check(data({ soldiers: [a], tasks: [two], constraints: [max] }), sh, [asg(sh[0], 'a'), asg(sh[3], 'a')]);
    expect(v2.some((v) => v.code === 'CONSTRAINT_BROKEN')).toBe(true);

    const only = task({ id: 'o', name: 'עמדה', allowedPlatoons: ['p9'] });
    const sh3 = generateShifts([only], from, to, settings);
    expect(codes(check(data({ soldiers: [a], tasks: [only] }), sh3, [asg(sh3[0], 'a')]).filter((v) => v.shiftIds[0] === sh3[0].id))).toEqual(['CONSTRAINT_BROKEN']);
  });

  it('split shift (partial assignments) counts as one seat', () => {
    const k = task({ id: 'q', name: 'ק מוצב', shiftDurationMin: 1440 });
    const sh = generateShifts([k], from, to, settings);
    const vs = check(data({ soldiers: [a, b], tasks: [k] }), sh, [
      asg(sh[0], 'a', { to: at('2026-12-02', '18:00'), note: 'עד 18:00' }),
      asg(sh[0], 'b', { from: at('2026-12-02', '18:00') }),
    ]);
    expect(vs).toEqual([]);
  });
});
