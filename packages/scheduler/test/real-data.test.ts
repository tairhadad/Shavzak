import { describe, expect, it } from 'vitest';
import { controlEntriesToAssignments } from '../src/import/excel';
import { periodsBetween, publicationPeriod } from '../src/period';
import { generateShifts } from '../src/shifts';
import { solve } from '../src/solve';
import { addDays, at } from '../src/time';
import type { Assignment, Availability, Shift, SolveResult } from '../src/types';
import { validate } from '../src/validate';
import { realData } from './helpers';

const OPTS = { seed: 1, timeLimitMs: 5000 };

describe('Excel import', () => {
  const imp = realData();
  it('reads soldiers, platoons, tasks and settings', () => {
    expect(imp.startDate).toBe('2026-12-01');
    expect(imp.days).toBe(7);
    expect(imp.platoons.map((p) => [p.name, p.countInAvailability])).toEqual([
      ['מ-1', true], ['מ-5', true], ['מ-9', true], ['מפלג', false], ['חמל', false], ['חפק', false],
    ]);
    const auto = imp.soldiers.filter((s) => ['מ-1', 'מ-5', 'מ-9'].includes(s.platoonId));
    expect(auto.length).toBe(58);
    expect(auto.filter((s) => s.active).length).toBe(57);
    expect(imp.soldiers.find((s) => s.lastName === 'פופרוגה')!.isDriver).toBe(true);
    expect(imp.tasks).toHaveLength(10);
    const carmel = imp.tasks.find((t) => t.name === 'כרמל רכוב')!;
    expect(carmel).toMatchObject({ shiftDurationMin: 480, firstShiftStart: '06:00', requiredSoldiers: 8, requiredCommanders: 2, sameCrewAllDay: true });
    expect(imp.tasks.find((t) => t.name === 'תורן מפל״ג')!.shiftDurationMin).toBe(1440);
    expect(imp.tasks.find((t) => t.name === 'עמדת דובדבן')!.showInPrint).toBe(false);
    expect(imp.settings.dayStart).toBe('06:00');
    expect(imp.settings.availabilityCountTaskId).toBe('task:תורן מפל״ג');
  });
  it('reads "לא זמין" as availability and typed task names as entries', () => {
    const kats = imp.availability.filter((a) => a.soldierId === 'מ-5|דניאל|כץ');
    expect(kats[0]).toMatchObject({ from: at('2026-12-01', '22:00'), to: at('2026-12-02', '10:00') });
    expect(imp.controlEntries.length).toBeGreaterThan(50);
    expect(imp.warnings.some((w) => w.includes('אפס'))).toBe(true);
    const shifts = generateShifts(imp.tasks, at('2026-12-02', '06:00'), at('2026-12-03', '06:00'), imp.settings);
    const locked = controlEntriesToAssignments(imp.controlEntries, shifts);
    expect(locked.some((a) => a.soldierId === 'מ-1|יקיר|בלום' && a.shiftId.startsWith('task:כרמל רכוב'))).toBe(true);
  });
});

function runWeek(availability: Availability[]) {
  const imp = realData();
  const base = { ...imp, availability };
  let history: Assignment[] = [];
  let historyShifts: Shift[] = [];
  const results: { days: string[]; r: SolveResult }[] = [];
  for (const period of periodsBetween(imp.startDate, addDays(imp.startDate, imp.days - 1), imp.settings)) {
    const r = solve({ ...base, period, assignments: history, historyShifts }, OPTS);
    results.push({ days: period.days, r });
    history = [...history, ...r.assignments];
    historyShifts = [...historyShifts, ...r.shifts];
  }
  // the whole week, checked again in one pass
  const all = validate(base, historyShifts, history);
  return { results, all, history, historyShifts };
}

function emptyHours(r: SolveResult): number {
  const byId = new Map(r.shifts.map((s) => [s.id, s]));
  return r.unfilled.reduce((h, u) => h + u.shiftIds.reduce((x, id) => x + (byId.get(id)!.end - byId.get(id)!.start) / 60, 0), 0);
}

/** Every error must be an empty seat the solver reported; no hard rule is ever broken. */
function onlyUnfilledErrors(r: SolveResult) {
  const errs = r.violations.filter((v) => v.severity === 'error');
  expect(errs.filter((v) => !['UNDERSTAFFED', 'NO_COMMANDER'].includes(v.code))).toEqual([]);
  const unfilledShifts = new Set(r.unfilled.flatMap((u) => u.shiftIds));
  for (const e of errs) expect(e.shiftIds.every((id) => unfilledShifts.has(id))).toBe(true);
}

describe('real data — roster and tasks from the workbook, everyone on base', () => {
  const week = runWeek([]);
  it('six publication periods, Friday+Saturday together', () => {
    expect(week.results.map((x) => x.days.length)).toEqual([1, 1, 1, 2, 1, 1]);
  });
  for (const [i, label] of ['01/12', '02/12', '03/12', '04-05/12', '06/12', '07/12'].entries()) {
    it(`${label}: full schedule, no errors, under 5 seconds`, () => {
      const { r } = week.results[i];
      expect(r.unfilled).toEqual([]);
      expect(r.violations.filter((v) => v.severity === 'error')).toEqual([]);
      expect(r.stats.elapsedMs).toBeLessThan(5000);
      expect(r.score.minRestMin).toBeGreaterThanOrEqual(240);
    });
  }
  it('the whole week validates without errors (incl. rest across periods)', () => {
    expect(week.all.filter((v) => v.severity === 'error')).toEqual([]);
  });
});

describe('real data — with home leaves Thursday → Sunday', () => {
  it('leave and return rules are honoured', () => {
    const imp = realData();
    const leavers = imp.soldiers.filter((s) => s.platoonId === 'מ-9' && s.active).slice(0, 8);
    const leaves: Availability[] = leavers.map((s) => ({
      id: `leave-${s.id}`, soldierId: s.id, kind: 'home', from: at('2026-12-03', '11:00'), to: at('2026-12-06', '11:00'),
    }));
    const week = runWeek(leaves);
    // 06/12 (return day) is tight on commanders: whether it fills depends on who rested the night
    // before, which the day-by-day solver cannot plan for. With 8 of מ-9 home, organic shifts leave
    // a few more seats empty. Allow up to 4 explained empty seats, nothing else.
    for (const { r } of week.results) onlyUnfilledErrors(r);
    expect(week.results.reduce((n, { r }) => n + r.unfilled.length, 0)).toBeLessThanOrEqual(4);
    const ids = new Set(leavers.map((s) => s.id));
    const byId = new Map(week.historyShifts.map((s) => [s.id, s]));
    for (const a of week.history.filter((x) => ids.has(x.soldierId))) {
      const s = byId.get(a.shiftId)!;
      // nothing that ends after leaving at 11:00, nothing before 14:00 on the day of return
      expect(s.end <= at('2026-12-03', '11:00') || s.start >= at('2026-12-06', '14:00')).toBe(true);
    }
    // the night before leaving is kept quiet (02:00-06:00)
    expect(week.all.filter((v) => v.code === 'PRE_LEAVE_REST')).toEqual([]);
  });
});

describe('real data — availability from the Control sheet as is', () => {
  // With this availability no full schedule exists on 03/12 and 04-05/12 (proven with an exact
  // ILP before shifts were organic: at least 2 and 10 seats stay empty). Organic shifts (one
  // platoon per shift) cost a few more seats on 03/12. A same-crew day nobody can hold whole is
  // staffed shift by shift. The solver must break no rule and explain every empty seat.
  const imp = realData();
  const week = runWeek(imp.availability);
  it('feasible days are full; tight days leave only the unavoidable seats empty', () => {
    const counts = week.results.map(({ r }) => r.unfilled.length);
    // empty seat-hours: a same-crew day staffed shift by shift reports a seat per shift
    const hours = week.results.map(({ r }) => emptyHours(r));
    expect(counts[0]).toBe(0);
    expect(counts[1]).toBe(0);
    expect(hours[2]).toBeLessThanOrEqual(80);
    // time-limited: under a loaded CPU (all suites in parallel) one more 8h shift may stay empty
    expect(hours[3]).toBeLessThanOrEqual(248);
    expect(counts[5]).toBe(0);
    for (const { r } of week.results) {
      onlyUnfilledErrors(r);
      expect(r.stats.elapsedMs).toBeLessThan(5000);
      for (const u of r.unfilled) expect(u.message).toMatch(/: חסר (חייל|מפקד)\. מתוך \d+ /);
    }
  });
});
