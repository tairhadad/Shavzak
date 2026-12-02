import { describe, expect, it } from 'vitest';
import { nextPublicationPeriod, periodsBetween, publicationPeriod } from '../src/period';
import { withDefaults } from '../src/settings';
import { generateShifts } from '../src/shifts';
import { at, clockOf, dayOfWeek, minutesInWindow } from '../src/time';
import { task } from './helpers';

const settings = withDefaults();

describe('time', () => {
  it('day of week', () => {
    expect(dayOfWeek('2026-12-02')).toBe(3); // Wednesday
    expect(dayOfWeek('2026-12-04')).toBe(5); // Friday
  });
  it('night window crossing midnight', () => {
    expect(minutesInWindow({ from: '22:00', to: '06:00' }, at('2026-12-02', '18:00'), at('2026-12-03', '02:00'))).toBe(240);
  });
});

describe('publication period', () => {
  it('a weekday is 24 hours from 06:00', () => {
    const p = publicationPeriod('2026-12-02', settings);
    expect(p.from).toBe(at('2026-12-02', '06:00'));
    expect(p.to).toBe(at('2026-12-03', '06:00'));
    expect(p.days).toEqual(['2026-12-02']);
  });
  it('Friday and Saturday are one period until Sunday 06:00', () => {
    for (const d of ['2026-12-04', '2026-12-05']) {
      const p = publicationPeriod(d, settings);
      expect(p.days).toEqual(['2026-12-04', '2026-12-05']);
      expect(p.from).toBe(at('2026-12-04', '06:00'));
      expect(p.to).toBe(at('2026-12-06', '06:00'));
    }
  });
  it('on Thursday the suggested schedule is Friday-Saturday', () => {
    expect(nextPublicationPeriod('2026-12-03', settings).days).toEqual(['2026-12-04', '2026-12-05']);
    expect(nextPublicationPeriod('2026-12-01', settings).days).toEqual(['2026-12-02']);
  });
  it('periods of a week', () => {
    const ps = periodsBetween('2026-12-01', '2026-12-07', settings);
    expect(ps.map((p) => p.days.join('+'))).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04+2026-12-05',
      '2026-12-06',
      '2026-12-07',
    ]);
  });
  it('combined days are configurable', () => {
    const p = publicationPeriod('2026-12-04', withDefaults({ weekendCombinedDays: [] }));
    expect(p.days).toEqual(['2026-12-04']);
  });
});

describe('shift generation', () => {
  const from = at('2026-12-02', '06:00');
  const to = at('2026-12-03', '06:00');
  const times = (t: Parameters<typeof task>[0]) => generateShifts([task(t)], from, to, settings).map((s) => `${clockOf(s.start)}-${clockOf(s.end)}`);

  it('4, 8 and 24 hour shifts', () => {
    expect(times({ id: 'a' })).toEqual(['06:00-10:00', '10:00-14:00', '14:00-18:00', '18:00-22:00', '22:00-02:00', '02:00-06:00']);
    expect(times({ id: 'b', shiftDurationMin: 480 })).toEqual(['06:00-14:00', '14:00-22:00', '22:00-06:00']);
    expect(times({ id: 'c', shiftDurationMin: 1440 })).toEqual(['06:00-06:00']);
  });
  it('3-hour shifts and any start time', () => {
    expect(times({ id: 'd', shiftDurationMin: 180, firstShiftStart: '07:00' })).toHaveLength(8);
    expect(times({ id: 'd', shiftDurationMin: 180, firstShiftStart: '07:00' })[0]).toBe('07:00-10:00');
  });
  it('durations that do not divide the day are cut at the end of the cycle', () => {
    expect(times({ id: 'e', shiftDurationMin: 300 })).toEqual(['06:00-11:00', '11:00-16:00', '16:00-21:00', '21:00-02:00', '02:00-06:00']);
  });
  it('active window (crossing midnight)', () => {
    expect(times({ id: 'f', activeWindow: { from: '22:00', to: '06:00' } })).toEqual(['22:00-02:00', '02:00-06:00']);
    expect(times({ id: 'g', activeWindow: { from: '08:00', to: '12:00' }, firstShiftStart: '06:00' })).toEqual(['10:00-14:00'.replace('14:00', '12:00')]);
  });
  it('active days and disabled tasks', () => {
    expect(times({ id: 'h', activeDays: [4] })).toEqual([]); // 02/12 is Wednesday
    expect(times({ id: 'h', activeDays: [3] })).toHaveLength(6);
    expect(times({ id: 'i', disabled: true })).toEqual([]);
  });
  it('shift ids are stable', () => {
    const s = generateShifts([task({ id: 'a' })], from, to, settings);
    expect(s[0].id).toBe('a@2026-12-02T06:00');
    expect(s[5].day).toBe('2026-12-02');
  });
});
