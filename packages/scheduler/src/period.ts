import { addDays, at, dayOfWeek } from './time';
import type { DateStr, Period, Settings } from './types';

/**
 * The publication period that contains `targetDay`.
 * Normally one schedule day (dayStart → dayStart next day). If the day is one of
 * `weekendCombinedDays`, the period spans the whole consecutive run of combined days
 * (e.g. Friday 06:00 → Sunday 06:00).
 */
export function publicationPeriod(targetDay: DateStr, settings: Settings): Period {
  const combined = new Set(settings.weekendCombinedDays);
  let first = targetDay;
  let last = targetDay;
  if (combined.has(dayOfWeek(targetDay))) {
    // walk back/forward over consecutive combined days (max a week, to be safe)
    for (let i = 0; i < 6 && combined.has(dayOfWeek(addDays(first, -1))); i++) first = addDays(first, -1);
    for (let i = 0; i < 6 && combined.has(dayOfWeek(addDays(last, 1))); i++) last = addDays(last, 1);
  }
  const days: DateStr[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  return {
    from: at(first, settings.dayStart),
    to: at(addDays(last, 1), settings.dayStart),
    days,
  };
}

/** The period suggested on `today`: the one starting tomorrow (on Thursday → Friday+Saturday). */
export function nextPublicationPeriod(today: DateStr, settings: Settings): Period {
  return publicationPeriod(addDays(today, 1), settings);
}

/** Consecutive publication periods covering [firstDay, lastDay]. */
export function periodsBetween(firstDay: DateStr, lastDay: DateStr, settings: Settings): Period[] {
  const out: Period[] = [];
  let d = firstDay;
  while (d <= lastDay) {
    const p = publicationPeriod(d, settings);
    // a combined period that started before firstDay is clipped to start at firstDay
    if (p.days[0] < d) {
      const days = p.days.filter((x) => x >= d);
      out.push({ from: at(d, settings.dayStart), to: p.to, days });
    } else {
      out.push(p);
    }
    d = addDays(out[out.length - 1].days[out[out.length - 1].days.length - 1], 1);
  }
  return out;
}
