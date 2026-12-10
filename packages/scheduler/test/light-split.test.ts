import { describe, expect, it } from 'vitest';
import { publicationPeriod } from '../src/period';
import { withDefaults } from '../src/settings';
import { carryInShifts, generateShifts } from '../src/shifts';
import { solve } from '../src/solve';
import type { Assignment, Constraint, Platoon, SolveInput, SolveResult, Task } from '../src/types';
import { validate } from '../src/validate';
import { data, soldier, task } from './helpers';

const DAY = '2026-12-02';
const settings = withDefaults();
const period = publicationPeriod(DAY, settings);
const FAST = { seed: 3, maxIterations: 20_000, timeLimitMs: 4000 };
const P: Platoon = { id: 'pa', name: 'מ-1', countInAvailability: true };

function input(partial: Partial<SolveInput>): SolveInput {
  return { ...data({ platoons: [P] }), period, assignments: [], ...partial };
}
const cannot = (soldierId: string, from: string, to: string): Constraint => ({
  id: `c-${soldierId}`,
  soldierId,
  type: 'cannot_time',
  timeWindow: { from, to },
  hard: true,
  source: 'manual',
});

describe('light tasks — no minimum rest between two of them', () => {
  const two = (light: boolean): Task[] => [
    task({ id: 'a', name: 'א', shiftDurationMin: 240, firstShiftStart: '06:00', activeWindow: { from: '06:00', to: '10:00' }, light }),
    task({ id: 'b', name: 'ב', shiftDurationMin: 240, firstShiftStart: '10:00', activeWindow: { from: '10:00', to: '14:00' }, light }),
  ];

  it('one soldier holds both back to back only when both are light', () => {
    const soldiers = [soldier({ id: 'x', platoonId: 'pa' })];
    expect(solve(input({ soldiers, tasks: two(false) }), FAST).unfilled).toHaveLength(1);
    const r = solve(input({ soldiers, tasks: two(true) }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(r.violations.filter((v) => v.code === 'REST_TOO_SHORT')).toEqual([]);
  });

  it("a light task after a normal one still needs the rest", () => {
    const [a, b] = two(true);
    const r = solve(input({ soldiers: [soldier({ id: 'x', platoonId: 'pa' })], tasks: [{ ...a, light: false }, b] }), FAST);
    expect(r.unfilled).toHaveLength(1);
  });
});

describe('tasks that do not count toward the daily hours', () => {
  it('a 24-hour shift gets no overtime note', () => {
    const t = task({ id: 'duty', name: 'ק מוצב', shiftDurationMin: 1440, noDailyLimit: true });
    const r = solve(input({ soldiers: [soldier({ platoonId: 'pa' })], tasks: [t] }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.score.overtime).toBe(0);
  });
});

describe('splitting a shift nobody can hold whole', () => {
  const duty = task({
    id: 'duty',
    name: 'תורן מפל״ג',
    shiftDurationMin: 840,
    firstShiftStart: '08:00',
    activeWindow: { from: '08:00', to: '22:00' },
    splittable: true,
  });
  const x = soldier({ id: 'x', firstName: 'אבי', lastName: 'כהן', platoonId: 'pa' });
  const y = soldier({ id: 'y', firstName: 'בני', lastName: 'לוי', platoonId: 'pa' });
  const constraints = [cannot('x', '15:00', '22:00'), cannot('y', '08:00', '15:00')];

  it('splits the seat at the changeover, with a note, and the schedule is valid', () => {
    const r = solve(input({ soldiers: [x, y], tasks: [duty], constraints }), FAST);
    expect(r.unfilled).toEqual([]);
    const parts = r.assignments.map((a) => [a.soldierId, a.from! - period.from, a.to! - period.from]);
    // the period starts at 06:00: 08:00 = 120, 15:00 = 540, 22:00 = 960
    expect(parts).toEqual([
      ['x', 120, 540],
      ['y', 540, 960],
    ]);
    expect(r.notes).toEqual([{ day: DAY, text: '02/12 08:00-22:00, תורן מפל״ג: אין מי שיחזיק את כל המשמרת, ולכן אבי כהן עד 15:00 ואז בני לוי' }]);
    expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
  });

  it('does not split when the task does not allow it, or when one soldier can hold it', () => {
    expect(solve(input({ soldiers: [x, y], tasks: [{ ...duty, splittable: false }], constraints }), FAST).unfilled).toHaveLength(1);
    const r = solve(input({ soldiers: [x, y], tasks: [duty], constraints: constraints.slice(0, 1) }), FAST);
    expect(r.assignments.map((a) => [a.soldierId, a.from])).toEqual([['y', undefined]]);
  });

  it('validate counts the two halves as one soldier', () => {
    const shifts = generateShifts([duty], period.from, period.to, settings);
    const sh = shifts[0];
    const mid = sh.start + 420;
    const assignments: Assignment[] = [
      { id: 'a', shiftId: sh.id, soldierId: 'x', role: 'soldier', locked: true, from: sh.start, to: mid },
      { id: 'b', shiftId: sh.id, soldierId: 'y', role: 'soldier', locked: true, from: mid, to: sh.end },
    ];
    const v = validate(data({ platoons: [P], soldiers: [x, y], tasks: [duty] }), shifts, assignments);
    expect(v.filter((e) => e.code === 'UNDERSTAFFED' || e.code === 'OVERSTAFFED')).toEqual([]);
  });
});

describe('same crew all day, unless no crew can hold the whole day', () => {
  const patrol = task({ id: 'rk', name: 'כרמל רכוב', shiftDurationMin: 480, requiredSoldiers: 2, sameCrewAllDay: true, mixedPlatoons: true });

  it('one crew for the day when it can', () => {
    const soldiers = [soldier({ id: 'a', platoonId: 'pa' }), soldier({ id: 'b', platoonId: 'pa' }), soldier({ id: 'c', platoonId: 'pa' })];
    const r = solve(input({ soldiers, tasks: [patrol] }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(new Set(r.assignments.map((a) => a.soldierId)).size).toBe(2);
    expect(r.notes.filter((n) => n.text.includes('צוות'))).toEqual([]);
  });

  it('a crew per shift when people leave during the day, with a note', () => {
    // a and b go home at 14:00, c and d arrive at 14:00: no pair is on base the whole day
    const soldiers = ['a', 'b', 'c', 'd'].map((id) => soldier({ id, platoonId: 'pa' }));
    const from = period.from;
    const availability = [
      ...['a', 'b'].map((id) => ({ id: `h-${id}`, soldierId: id, kind: 'other' as const, from: from + 480, to: from + 1440 })),
      ...['c', 'd'].map((id) => ({ id: `h-${id}`, soldierId: id, kind: 'other' as const, from, to: from + 480 })),
    ];
    const r = solve(input({ soldiers, tasks: [patrol], availability }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(r.notes.map((n) => n.text)).toContain('02/12 06:00-06:00, כרמל רכוב: אין צוות אחד שיכול להחזיק את כל היום, ולכן צוות לכל משמרת');
    expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
  });
});

describe('a concurrent task is held alongside the others', () => {
  const duty = task({ id: 'k', name: 'ק מוצב', shiftDurationMin: 1440, concurrent: true });
  const post = task({ id: 'p', name: 'עמדה', shiftDurationMin: 480 });

  it('one soldier holds ק מוצב and a post at the same time', () => {
    const soldiers = [soldier({ id: 'x', platoonId: 'pa' }), soldier({ id: 'y', platoonId: 'pa' })];
    const r = solve(input({ soldiers, tasks: [duty, post] }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
  });

  it('without the switch the same roster leaves a seat empty', () => {
    const soldiers = [soldier({ id: 'x', platoonId: 'pa' }), soldier({ id: 'y', platoonId: 'pa' })];
    expect(solve(input({ soldiers, tasks: [{ ...duty, concurrent: false }, post] }), FAST).unfilled.length).toBeGreaterThan(0);
  });

  it('validate: no double booking against a concurrent task, but two concurrent tasks still clash', () => {
    const shifts = generateShifts([duty, post], period.from, period.to, settings);
    const d = shifts.find((s) => s.taskId === 'k')!;
    const p = shifts.find((s) => s.taskId === 'p')!;
    const a = (sh: typeof d, id: string): Assignment => ({ id, shiftId: sh.id, soldierId: 'x', role: 'soldier', locked: true });
    const base = data({ platoons: [P], soldiers: [soldier({ id: 'x', platoonId: 'pa' })], tasks: [duty, post] });
    expect(validate(base, shifts, [a(d, '1'), a(p, '2')]).filter((v) => v.code === 'DOUBLE_BOOKED')).toEqual([]);
    const both = { ...base, tasks: [duty, { ...post, concurrent: true }] };
    expect(validate(both, shifts, [a(d, '1'), a(p, '2')]).filter((v) => v.code === 'DOUBLE_BOOKED')).toHaveLength(1);
    const outside = { ...base, tasks: [duty, { ...post, outsidePost: true }] };
    expect(validate(outside, shifts, [a(d, '1'), a(p, '2')]).filter((v) => v.code === 'DOUBLE_BOOKED')).toHaveLength(1);
  });

  it('not together with a task outside the post (patrol), and the reason says so', () => {
    const soldiers = [soldier({ id: 'x', platoonId: 'pa' }), soldier({ id: 'y', platoonId: 'pa' })];
    const patrol = { ...post, name: 'סיור', outsidePost: true };
    const r = solve(input({ soldiers, tasks: [duty, patrol] }), FAST);
    expect(r.unfilled.length).toBeGreaterThan(0);
    expect(r.violations.filter((v) => v.code === 'DOUBLE_BOOKED')).toEqual([]);
    // the soldier on ק מוצב is never on patrol at the same time
    const taskOf = new Map(r.shifts.map((s) => [s.id, s.taskId]));
    const tasksOf = (id: string) => new Set(r.assignments.filter((a) => a.soldierId === id).map((a) => taskOf.get(a.shiftId)));
    for (const s of soldiers) expect(tasksOf(s.id).has('k') && tasksOf(s.id).has('p')).toBe(false);
    // the same roster with the patrol inside the post is filled
    expect(solve(input({ soldiers, tasks: [duty, post] }), FAST).unfilled).toEqual([]);
  });
});

describe('tasks that may be short ("חסר באישור") give way to the ones that must be full', () => {
  const a = task({ id: 'a', name: 'כרמל מוצב', shiftDurationMin: 1440 });
  const b = task({ id: 'b', name: 'תאנה', shiftDurationMin: 1440 });

  it('the only soldier goes to the task that must be full', () => {
    const soldiers = [soldier({ id: 'x', platoonId: 'pa' })];
    for (const [short, full] of [[a, b], [b, a]]) {
      const r = solve(input({ soldiers, tasks: [{ ...short, canBeShort: true }, full] }), FAST);
      expect(r.unfilled.map((u) => u.taskId)).toEqual([short.id]);
      expect(r.score.unfilled).toBe(1);
    }
  });
});

describe('כרמל רכוב: a platoon a day in turn, with a קצין/סמל among its commanders', () => {
  const PL = [
    { id: 'p1', name: 'מ-1', countInAvailability: true },
    { id: 'p5', name: 'מ-5', countInAvailability: true },
    { id: 'p9', name: 'מ-9', countInAvailability: true },
  ];
  const carmel = task({
    id: 'rk',
    name: 'כרמל רכוב',
    shiftDurationMin: 1440,
    firstShiftStart: '14:00',
    requiredSoldiers: 3,
    requiredCommanders: 2,
    seniorCommanders: 1,
    platoonRotation: ['p1', 'p5', 'p9'],
    noDailyLimit: true,
  });
  const crew = (p: string) => [
    soldier({ id: `${p}-s`, platoonId: p, commanderLevel: 2 }),
    soldier({ id: `${p}-c`, platoonId: p, commanderLevel: 1 }),
    soldier({ id: `${p}-x`, platoonId: p }),
  ];
  const soldiers = PL.flatMap((p) => crew(p.id));
  const base = (partial: Partial<SolveInput>): SolveInput => ({ ...data({ platoons: PL }), period, assignments: [], soldiers, tasks: [carmel], ...partial });
  const platoonsOf = (r: SolveResult) => [...new Set(r.assignments.map((a) => soldiers.find((s) => s.id === a.soldierId)!.platoonId))];
  const yesterday = (p: string) => {
    const historyShifts = generateShifts([carmel], period.from - 1440, period.from, settings);
    const assignments: Assignment[] = crew(p).map((s) => ({ id: `h#${s.id}`, shiftId: historyShifts[0].id, soldierId: s.id, role: 'soldier', locked: true }));
    return { historyShifts, assignments };
  };

  it('the platoon after yesterday\'s holder takes it, with its קצין/סמל', () => {
    const r = solve(base(yesterday('p1')), FAST);
    expect(r.unfilled).toEqual([]);
    expect(platoonsOf(r)).toEqual(['p5']);
    expect(r.assignments.map((a) => a.soldierId)).toContain('p5-s');
    expect(r.notes).toEqual([]);
  });

  it('wraps around: after מ-9 comes מ-1; with no history the first one starts', () => {
    expect(platoonsOf(solve(base(yesterday('p9')), FAST))).toEqual(['p1']);
    expect(platoonsOf(solve(base({}), FAST))).toEqual(['p1']);
  });

  it('a platoon without its קצין/סמל on base passes the turn, with a note', () => {
    const from = period.from;
    const availability = [{ id: 'h', soldierId: 'p5-s', kind: 'home' as const, from, to: from + 2880 }];
    const r = solve(base({ ...yesterday('p1'), availability }), FAST);
    expect(platoonsOf(r)).toEqual(['p9']);
    expect(r.notes.map((n) => n.text)).toEqual(['כרמל רכוב: תורה של מ-5, אבל אין לה צוות מלא פנוי, ולכן מ-9 עולה']);
  });

  it('validate asks for the קצין/סמל', () => {
    const shifts = generateShifts([carmel], period.from, period.to, settings);
    const assignments: Assignment[] = crew('p1').slice(1).concat(soldier({ id: 'p1-y', platoonId: 'p1' })).map((s) => ({ id: s.id, shiftId: shifts[0].id, soldierId: s.id, role: 'soldier', locked: true }));
    const v = validate({ ...data({ platoons: PL }), soldiers: [...soldiers, soldier({ id: 'p1-y', platoonId: 'p1' })], tasks: [carmel] }, shifts, assignments);
    expect(v.filter((x) => x.code === 'NO_COMMANDER').map((x) => x.message)).toEqual(['כרמל רכוב 02/12 14:00-14:00: חסר מפקד קצין/סמל']);
  });
});

describe('guidelines: כרמל מוצב without rest, nights, leaving day', () => {
  it('כרמל מוצב right after a task that needs rest', () => {
    const tasks = [
      task({ id: 'a', name: 'תאנה', shiftDurationMin: 480, firstShiftStart: '06:00', activeWindow: { from: '06:00', to: '14:00' }, restAfterMin: 480 }),
      task({ id: 'm', name: 'כרמל מוצב', shiftDurationMin: 480, firstShiftStart: '14:00', activeWindow: { from: '14:00', to: '22:00' }, noRestAround: true }),
    ];
    const r = solve(input({ soldiers: [soldier({ id: 'x', platoonId: 'pa' })], tasks }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(r.violations.filter((v) => v.code === 'REST_TOO_SHORT')).toEqual([]);
  });

  it('the night goes to whoever did no night lately', () => {
    const night = task({ id: 'n', name: 'עמדה', shiftDurationMin: 480, firstShiftStart: '22:00', activeWindow: { from: '22:00', to: '06:00' } });
    const x = soldier({ id: 'x', platoonId: 'pa' });
    const y = soldier({ id: 'y', platoonId: 'pa' });
    const historyShifts = generateShifts([night], period.from - 2 * 1440, period.from, settings);
    // x did both of the last two nights
    const assignments: Assignment[] = historyShifts.map((s, i) => ({ id: `h${i}`, shiftId: s.id, soldierId: 'x', role: 'soldier', locked: true }));
    const r = solve(input({ soldiers: [x, y], tasks: [night], historyShifts, assignments }), FAST);
    expect(r.assignments.map((a) => a.soldierId)).toEqual(['y']);
  });

  it('on the day of leaving, rather no task in the morning', () => {
    const morning = task({ id: 'g', name: 'ש.ג.', shiftDurationMin: 240, firstShiftStart: '06:00', activeWindow: { from: '06:00', to: '10:00' } });
    const x = soldier({ id: 'x', platoonId: 'pa' });
    const y = soldier({ id: 'y', platoonId: 'pa' });
    const leave = { id: 'l', soldierId: 'x', kind: 'home' as const, from: period.from + 300, to: period.from + 3 * 1440 };
    const r = solve(input({ soldiers: [x, y], tasks: [morning], availability: [leave] }), FAST);
    expect(r.assignments.map((a) => a.soldierId)).toEqual(['y']);
    // and the other way round
    const r2 = solve(input({ soldiers: [x, y], tasks: [morning], availability: [{ ...leave, soldierId: 'y' }] }), FAST);
    expect(r2.assignments.map((a) => a.soldierId)).toEqual(['x']);
  });
});

describe('a driver kept for driving', () => {
  it('is not auto-assigned while reserved, and is once switched off', () => {
    const t = task({ id: 'g', name: 'ש.ג.', shiftDurationMin: 240, firstShiftStart: '06:00', activeWindow: { from: '06:00', to: '10:00' } });
    const d = soldier({ id: 'd', platoonId: 'pa', isDriver: true, reservedForDriving: true });
    const r = solve(input({ soldiers: [d], tasks: [t] }), FAST);
    expect(r.assignments).toEqual([]);
    expect(r.unfilled.length).toBe(1);
    const r2 = solve(input({ soldiers: [{ ...d, reservedForDriving: false }], tasks: [t] }), FAST);
    expect(r2.assignments.map((a) => a.soldierId)).toEqual(['d']);
  });
});

describe('a task of difficulty 0 (כרמל מוצב)', () => {
  it('solves without errors and adds no load', () => {
    const t = task({ id: 'm', name: 'כרמל מוצב', shiftDurationMin: 480, difficultyWeight: 0, noRestAround: true });
    const r = solve(input({ soldiers: [soldier({ id: 'x', platoonId: 'pa' }), soldier({ id: 'y', platoonId: 'pa' })], tasks: [t] }), FAST);
    expect(r.unfilled).toEqual([]);
    expect(Number.isFinite(r.score.total)).toBe(true);
  });
});

describe('a 24h shift from 14:00 after a day entered shift by shift (read from a file)', () => {
  const PL = [
    { id: 'p1', name: 'מ-1', countInAvailability: true },
    { id: 'p9', name: 'מ-9', countInAvailability: true },
  ];
  const carmel = task({ id: 'rk', name: 'כרמל רכוב', shiftDurationMin: 1440, firstShiftStart: '14:00', requiredSoldiers: 2, platoonRotation: ['p1', 'p9'], noDailyLimit: true, restAfterMin: 480 });
  const soldiers = ['p1', 'p9'].flatMap((p) => [soldier({ id: `${p}a`, platoonId: p }), soldier({ id: `${p}b`, platoonId: p })]);
  // yesterday as in the file: 14:00-22:00 and 22:00-06:00, held by מ-9
  const y = period.from - 1440;
  const historyShifts = [
    { id: 'rk@y14', taskId: 'rk', start: y + 480, end: y + 960, day: 'y' },
    { id: 'rk@y22', taskId: 'rk', start: y + 960, end: period.from, day: 'y' },
  ];
  const history: Assignment[] = historyShifts.flatMap((s) => ['p9a', 'p9b'].map((id) => ({ id: `${s.id}#${id}`, shiftId: s.id, soldierId: id, role: 'soldier' as const, locked: true })));

  it('the same crew holds 06:00-14:00, the next platoon goes up at 14:00, no rest errors', () => {
    const carry = carryInShifts([carmel], period.from, settings, { shifts: historyShifts, assignments: history });
    expect(carry.shifts.map((s) => [s.start - period.from, s.end - period.from])).toEqual([[0, 480]]);
    expect(carry.assignments.map((a) => a.soldierId)).toEqual(['p9a', 'p9b']);
    const shifts = [...carry.shifts, ...generateShifts([carmel], period.from, period.to, settings)];
    const r = solve(input({ soldiers, platoons: PL, tasks: [carmel], shifts, historyShifts, assignments: [...history, ...carry.assignments] }), FAST);
    expect(r.unfilled).toEqual([]);
    const who = (start: number) => r.assignments.filter((a) => r.shifts.find((s) => s.id === a.shiftId)!.start === start).map((a) => a.soldierId).sort();
    expect(who(period.from)).toEqual(['p9a', 'p9b']);
    expect(who(period.from + 480)).toEqual(['p1a', 'p1b']);
    expect(r.violations.filter((v) => v.severity !== 'info')).toEqual([]);
  });

  it('nothing is carried when yesterday already holds the 24h shift', () => {
    const whole = generateShifts([carmel], y, period.from, settings);
    const as: Assignment[] = [{ id: 'x', shiftId: whole[0].id, soldierId: 'p9a', role: 'soldier', locked: true }];
    expect(carryInShifts([carmel], period.from, settings, { shifts: whole, assignments: as }).shifts).toEqual([]);
  });
});

describe('no soldier twice in one shift', () => {
  it('validate reports it', () => {
    const t = task({ id: 'g', name: 'ש.ג.', shiftDurationMin: 240, requiredSoldiers: 2 });
    const shifts = generateShifts([t], period.from, period.to, settings);
    const as: Assignment[] = [
      { id: '1', shiftId: shifts[0].id, soldierId: 'x', role: 'soldier', locked: true },
      { id: '2', shiftId: shifts[0].id, soldierId: 'x', role: 'soldier', locked: true, to: shifts[0].start + 120 },
    ];
    const v = validate({ ...data({}), soldiers: [soldier({ id: 'x', platoonId: 'pa' })], tasks: [t] }, shifts, as);
    expect(v.filter((x) => x.code === 'DOUBLE_BOOKED').length).toBe(1);
  });

  it('the solver never seats a soldier twice in one shift, splits included (many seeds)', () => {
    const PL = ['p1', 'p2'].map((id) => ({ id, name: id, countInAvailability: true }));
    const tasks = [
      task({ id: 'rk', name: 'כרמל', shiftDurationMin: 1440, firstShiftStart: '14:00', requiredSoldiers: 6, splittable: true, noDailyLimit: true }),
      task({ id: 'g', name: 'ש.ג.', shiftDurationMin: 240, requiredSoldiers: 1 }),
    ];
    const soldiers = Array.from({ length: 14 }, (_, i) => soldier({ id: `s${i}`, platoonId: i % 2 ? 'p2' : 'p1' }));
    // a few on base only part of the day, so whole seats are scarce and splits happen
    const availability = soldiers.slice(0, 6).map((s, i) => ({ id: `a${i}`, soldierId: s.id, kind: 'other' as const, from: period.from + 600 + i * 120, to: period.from + 900 + i * 120 }));
    for (let seed = 1; seed <= 25; seed++) {
      const r = solve(input({ soldiers, platoons: PL, tasks, availability }), { seed, maxIterations: 4000, timeLimitMs: 2000 });
      const seen = new Set<string>();
      for (const a of r.assignments) {
        const key = `${a.shiftId}|${a.soldierId}|${a.from ?? ''}`;
        expect(seen.has(key), `seed ${seed}: ${key}`).toBe(false);
        seen.add(key);
      }
      expect(r.violations.filter((v) => v.code === 'DOUBLE_BOOKED'), `seed ${seed}`).toEqual([]);
    }
  });
});
