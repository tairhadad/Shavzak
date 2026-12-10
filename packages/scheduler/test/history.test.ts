import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dateFromFileName, resolveHistory, resolveHistoryDays, toBase64 } from '../src/import/history';
import { publicationPeriod } from '../src/period';
import { withDefaults } from '../src/settings';
import { solve } from '../src/solve';
import { at } from '../src/time';
import { HAS_REAL_DATA, P1, data, realData, soldier, task } from './helpers';

// A hand transcription of docs/reference/שבצק_031226.pdf. It holds real names, so like the reference
// files it stays on the developer's computer (fixtures/real is gitignored) and the test skips without it.
const FIXTURE_031226 = fileURLToPath(new URL('./fixtures/real/read-031226.ts', import.meta.url));
const HAS_031226 = HAS_REAL_DATA && existsSync(FIXTURE_031226);

const P5 = { id: 'p5', name: 'מ-5', countInAvailability: true };
const base = data({
  platoons: [P1, P5],
  soldiers: [
    soldier({ id: 'a', firstName: 'דניאל', lastName: 'כץ', platoonId: 'p5' }),
    soldier({ id: 'b', firstName: 'דניאל', lastName: 'כהן', platoonId: 'p1' }),
    soldier({ id: 'c', firstName: 'רון', lastName: 'לוי', platoonId: 'p1', commanderLevel: 1 }),
  ],
  tasks: [task({ id: 'gate', name: 'ש.ג.', requiredCommanders: 0 }), task({ id: 'patrol', name: 'סיור', shiftDurationMin: 480, requiredSoldiers: 2, requiredCommanders: 1 })],
});

describe('past schedule from a file', () => {
  it('reads the date from the file name', () => {
    expect(dateFromFileName('שבצק 041226.jpeg')).toBe('2026-12-04');
    expect(dateFromFileName('שבצק_031226.pdf')).toBe('2026-12-03');
    expect(dateFromFileName('scan.pdf')).toBeNull();
  });

  it('builds shifts by the schedule day: 02:00 is the next date, 06:00-06:00 is 24 hours', () => {
    const r = resolveHistory(
      { date: '2026-12-03', tasks: [{ task: 'שג', shifts: [{ from: '02:00', to: '06:00', people: [{ name: 'דניאל כץ' }] }, { from: '06:00', to: '06:00', people: [{ name: 'רון לוי' }] }] }] },
      base,
      null,
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.day.shifts.map((s) => [s.start, s.end, s.day])).toEqual([
      [at('2026-12-04', '02:00'), at('2026-12-04', '06:00'), '2026-12-03'],
      [at('2026-12-03', '06:00'), at('2026-12-04', '06:00'), '2026-12-03'],
    ]);
    expect(r.day.assignments.every((a) => a.locked)).toBe(true);
  });

  it('reads a file with two days (Friday and Saturday side by side) as two days', () => {
    const day = (date: string | null, name: string) => ({ date, tasks: [{ task: 'שג', shifts: [{ from: '06:00', to: '14:00', people: [{ name }] }] }] });
    const r = resolveHistoryDays({ days: [day('2026-12-11', 'דניאל כץ'), day(null, 'רון לוי')] }, base, null);
    if (!r.ok) throw new Error(r.error);
    // the second day has no date in the file: the day after the first
    expect(r.days.map((d) => d.date)).toEqual(['2026-12-11', '2026-12-12']);
    expect(r.days.map((d) => d.shifts.map((s) => [s.start, s.day]))).toEqual([[[at('2026-12-11', '06:00'), '2026-12-11']], [[at('2026-12-12', '06:00'), '2026-12-12']]]);
    expect(r.days.map((d) => d.assignments.length)).toEqual([1, 1]);
    // the same day twice is refused
    expect(resolveHistoryDays({ days: [day('2026-12-11', 'a'), day('2026-12-11', 'b')] }, base, null).ok).toBe(false);
    // one day, as the reader used to answer
    const one = resolveHistory(day('2026-12-11', 'דניאל כץ'), base, null);
    expect(one.ok && one.day.date).toBe('2026-12-11');
  });

  it('uses the platoon to tell namesakes apart, gives commander roles, and reports what it cannot match', () => {
    const r = resolveHistory(
      {
        date: null,
        tasks: [
          { task: 'סיור', shifts: [{ from: '06:00', to: '14:00', people: [{ name: 'דניאל', platoon: 'מ-5' }, { name: 'רון לוי', note: 'נהג' }, { name: 'משה זר' }], missing: 1 }] },
          { task: 'מטבח', shifts: [{ from: '06:00', to: '06:00', people: [{ name: 'דניאל כץ' }] }] },
        ],
      },
      base,
      '2026-12-03',
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.day.date).toBe('2026-12-03');
    expect(r.day.assignments.map((a) => [a.soldierId, a.role, a.note])).toEqual([['a', 'soldier', undefined], ['c', 'commander', 'נהג']]);
    expect(r.day.unknownNames).toEqual(['משה זר (סיור 06:00-14:00)']);
    expect(r.day.unknownTasks).toEqual(['מטבח']);
    expect(r.day.missing).toBe(1);
  });

  it('refuses malformed answers and a missing date', () => {
    expect(resolveHistory({ tasks: 'x' }, base, null).ok).toBe(false);
    expect(resolveHistory({ date: null, tasks: [] }, base, null)).toEqual({ ok: false, error: 'לא נמצא תאריך בקובץ או בשם הקובץ.' });
  });

  it('encodes files as standard base64', () => {
    for (const s of ['', 'a', 'ab', 'abc', 'שבצ״ק 2026']) {
      const bytes = new TextEncoder().encode(s);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    }
  });
});

describe.skipIf(!HAS_031226)('past schedule — 03/12 from the real PDF', async () => {
  const { READ_031226 } = await import(/* @vite-ignore */ FIXTURE_031226);
  const imp = realData();
  const r = resolveHistory(READ_031226, { ...imp, settings: withDefaults(imp.settings) }, '2026-12-03');

  it('matches every soldier and task', () => {
    if (!r.ok) throw new Error(r.error);
    expect(r.day.unknownNames).toEqual([]);
    expect(r.day.unknownTasks).toEqual([]);
    expect(r.day.shifts).toHaveLength(31);
    expect(r.day.assignments).toHaveLength(79);
  });

  it('the next day is planned with it as history (no repeating yesterday posts)', () => {
    if (!r.ok) throw new Error(r.error);
    const settings = withDefaults(imp.settings);
    const period = publicationPeriod('2026-12-04', settings);
    // a fixed number of iterations (not the clock) keeps the result the same on every machine
    const next = solve({ ...imp, settings, period, assignments: r.day.assignments, historyShifts: r.day.shifts }, { seed: 1, maxIterations: 400_000, timeLimitMs: 60_000 });
    // 04-05/12 are short of people in the Control sheet, so some seats stay empty; no rule is broken
    // against the imported day (rest after the night shift of 03/12 included)
    const errs = next.violations.filter((v) => v.severity === "error" && !["UNDERSTAFFED", "NO_COMMANDER"].includes(v.code));
    expect(errs).toEqual([]);
    // organic shifts and the daily-hours limit leave less room for rotating posts
    // (5 since the restore keeps the memberships right: the score had been missing a repeat)
    expect(next.score.repeats).toBeLessThanOrEqual(5);
  });
});
