import { describe, expect, it } from 'vitest';
import { assignManually, cellCandidates, swapAssignments } from '../src/manual';
import { withDefaults } from '../src/settings';
import { generateShifts } from '../src/shifts';
import { at } from '../src/time';
import type { Assignment } from '../src/types';
import { data, soldier, task } from './helpers';

const settings = withDefaults();
const gate = task({ id: 'gate', name: 'ש.ג.' });
const tena = task({ id: 'tena', name: 'תאנה', requiredSoldiers: 2, requiredCommanders: 1 });
const shifts = generateShifts([gate, tena], at('2026-12-02', '06:00'), at('2026-12-03', '06:00'), settings);
const sh = (id: string) => shifts.find((s) => s.id === id)!;

describe('manual editing', () => {
  const a = soldier({ id: 'a', firstName: 'רועי', lastName: 'מזר' });
  const b = soldier({ id: 'b', firstName: 'נווה', lastName: 'קרני' });
  const c = soldier({ id: 'c', firstName: 'גיא', lastName: 'נשר', commanderLevel: 1 });
  const home = { id: 'h', soldierId: 'b', kind: 'home' as const, from: at('2026-12-01', '11:00'), to: at('2026-12-05', '11:00') };
  const d = data({ soldiers: [a, b, c], tasks: [gate, tena], availability: [home] });

  it('lists legal soldiers first, most rested first, and explains the others', () => {
    const asg: Assignment[] = [{ id: 'x', shiftId: 'tena@2026-12-02T06:00', soldierId: 'a', role: 'soldier', locked: true }];
    const list = cellCandidates(d, shifts, asg, 'gate@2026-12-02T10:00');
    expect(list.map((x) => x.soldier.id)).toEqual(['c', 'b', 'a']);
    expect(list[0].ok).toBe(true);
    const roi = list.find((x) => x.soldier.id === 'a')!;
    expect(roi.ok).toBe(false);
    expect(roi.reasons[0]).toContain('מנוחה');
    expect(roi.restBeforeMin).toBe(0);
    expect(list.find((x) => x.soldier.id === 'b')!.reasons[0]).toContain('בבית');
  });

  it('assigns with the right role and locks', () => {
    const r = assignManually(d, shifts, [], 'tena@2026-12-02T14:00', 'c');
    expect(r).toEqual([{ id: 'tena@2026-12-02T14:00#c', shiftId: 'tena@2026-12-02T14:00', soldierId: 'c', role: 'commander', locked: true }]);
    expect(assignManually(d, shifts, r, 'tena@2026-12-02T14:00', 'c')).toBe(r);
  });

  it('swaps two soldiers between shifts', () => {
    const asg: Assignment[] = [
      { id: '1', shiftId: sh('gate@2026-12-02T06:00').id, soldierId: 'a', role: 'soldier', locked: false },
      { id: '2', shiftId: sh('gate@2026-12-02T14:00').id, soldierId: 'c', role: 'soldier', locked: false },
    ];
    const r = swapAssignments(asg, '1', '2');
    expect(r.map((x) => [x.shiftId.slice(-5), x.soldierId, x.locked])).toEqual([['06:00', 'c', true], ['14:00', 'a', true]]);
  });
});
