import { describe, expect, it } from 'vitest';
import { morningReport, platoonTasksMessage } from '../src/reports';
import { withDefaults } from '../src/settings';
import { generateShifts } from '../src/shifts';
import { at } from '../src/time';
import type { Assignment, Availability, Platoon } from '../src/types';
import { soldier, task } from './helpers';

const DAY = '2026-12-09'; // Wednesday
const settings = withDefaults();
const P: Platoon[] = [
  { id: 'p1', name: 'מ-1', countInAvailability: true },
  { id: 'p5', name: 'מ-5', countInAvailability: true },
];
const soldiers = [
  soldier({ id: 'a', firstName: 'אבי', lastName: 'כהן', platoonId: 'p5' }),
  soldier({ id: 'b', firstName: 'בני', lastName: 'לוי', platoonId: 'p5' }),
  soldier({ id: 'c', firstName: 'גיל', lastName: 'רז', platoonId: 'p1' }),
  soldier({ id: 'd', firstName: 'דן', lastName: 'שם', platoonId: 'p5' }),
];
const tasks = [task({ id: 'g', name: 'תאנה', shiftDurationMin: 240, order: 0 }), task({ id: 'p', name: 'סיור', shiftDurationMin: 480, order: 1 })];

describe('platoon tasks message', () => {
  it('lists the platoon\'s shifts by task, with hours, partial holders marked', () => {
    const shifts = generateShifts(tasks, at(DAY, '06:00'), at(DAY, '06:00') + 1440, settings);
    const g0 = shifts.find((s) => s.taskId === 'g')!;
    const p0 = shifts.find((s) => s.taskId === 'p')!;
    const as: Assignment[] = [
      { id: '1', shiftId: g0.id, soldierId: 'a', role: 'soldier', locked: false },
      { id: '2', shiftId: g0.id, soldierId: 'c', role: 'soldier', locked: false },
      { id: '3', shiftId: p0.id, soldierId: 'b', role: 'soldier', locked: false, from: p0.start, to: p0.start + 240 },
      { id: '4', shiftId: p0.id, soldierId: 'a', role: 'soldier', locked: false, from: p0.start + 240, to: p0.end },
    ];
    const text = platoonTasksMessage({ soldiers, platoons: P, tasks, availability: [], settings }, shifts, as, DAY, 'p5');
    expect(text).toBe(['משימות מ-5 – יום רביעי 09/12', '', '*תאנה*', '06:00-10:00: אבי כהן', '', '*סיור*', '06:00-14:00: בני לוי עד 10:00, אבי כהן מ-10:00'].join('\n'));
  });
});

describe('morning report', () => {
  it('counts who is on base, who leaves and returns today, and the exceptions', () => {
    const availability: Availability[] = [
      { id: 'x', soldierId: 'b', kind: 'home', from: at(DAY, '11:00'), to: at('2026-12-12', '11:00') },
      { id: 'y', soldierId: 'd', kind: 'home', from: at('2026-12-06', '11:00'), to: at(DAY, '11:00') },
      { id: 'z', soldierId: 'c', kind: 'sick', from: at(DAY, '00:00'), to: at('2026-12-10', '00:00'), note: 'גימלים' },
    ];
    const text = morningReport({ soldiers, platoons: P, tasks, availability, settings }, DAY);
    expect(text).toBe(
      [
        'דוח נוכחות פלוגה – יום רביעי 09/12 06:55',
        '',
        '*בבסיס (2 מתוך 4)*',
        'מ-5 (2): אבי כהן, בני לוי',
        '',
        '*יוצאים היום (1)*',
        'בני לוי 11:00',
        '',
        '*חוזרים היום (1)*',
        'דן שם 11:00',
        '',
        '*חריגים (1)*',
        'גיל רז: גימלים',
      ].join('\n'),
    );
    expect(morningReport({ soldiers, platoons: P, tasks, availability, settings }, DAY, 'p1')).toContain('*בבסיס (0 מתוך 1)*');
  });
});
