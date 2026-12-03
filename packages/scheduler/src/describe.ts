/**
 * Plain Hebrew sentences for constraints ("שמעון כהן לא בש.ג. ב-03/12 בין 02:00 ל-06:00").
 */
import type { Constraint, ConstraintType, DateStr, Platoon, Settings, Soldier, Task, TimeWindow } from './types';

export const CONSTRAINT_TYPE_LABELS: Record<ConstraintType, string> = {
  cannot_task: 'לא במשימה',
  cannot_time: 'לא בשעות',
  only_task: 'רק במשימה',
  max_shifts_per_day: 'מקסימום משמרות ביום',
  no_night: 'בלי לילות',
  pair_together: 'יחד באותה משמרת',
  pair_apart: 'לא באותה משמרת',
  min_rest: 'מנוחה מינימלית',
  custom: 'אחר (טקסט חופשי)',
};

export interface DescribeData {
  soldiers: Pick<Soldier, 'id' | 'firstName' | 'lastName'>[];
  platoons: Pick<Platoon, 'id' | 'name'>[];
  tasks: Pick<Task, 'id' | 'name'>[];
  settings?: Pick<Settings, 'nightWindow'>;
}

export function describeConstraint(c: Constraint, data: DescribeData): string {
  const who = describeWho(c, data);
  const other = c.otherSoldierId ? soldierName(data, c.otherSoldierId) : '?';
  const tasks = (c.taskIds ?? []).map((id) => data.tasks.find((t) => t.id === id)?.name ?? '?');
  const taskList = joinHe(tasks.map((t) => `ב${t}`), 'או');
  const when = describeDates(c.dateRange);
  const time = c.timeWindow ? ` בין ${c.timeWindow.from} ל-${c.timeWindow.to}` : '';
  const whenTime = [when, time.trim()].filter(Boolean).join(' ');
  const tail = whenTime ? ` ${whenTime}` : '';

  switch (c.type) {
    case 'cannot_task':
      return `${who} לא ${taskList || 'בשום משימה'}${tail}`;
    case 'cannot_time':
      return `${who} לא משובץ${tasks.length ? ` ${taskList}` : ''}${tail || ' (לא הוגדרו שעות)'}`;
    case 'only_task':
      return `${who} רק ${joinHe(tasks.map((t) => `ב${t}`), 'או') || '(לא נבחרה משימה)'}${tail}`;
    case 'max_shifts_per_day':
      return `${who} לכל היותר ${c.value ?? '?'} ${c.value === 1 ? 'משמרת' : 'משמרות'} ביום${when ? ` ${when}` : ''}`;
    case 'no_night': {
      const w: TimeWindow | undefined = c.timeWindow ?? data.settings?.nightWindow;
      return `${who} בלי משמרות לילה${w ? ` (${w.from}-${w.to})` : ''}${when ? ` ${when}` : ''}`;
    }
    case 'pair_together':
      return `${who} ו${other} באותה משמרת${when ? ` ${when}` : ''}`;
    case 'pair_apart':
      return `${who} ו${other} לא באותה משמרת${when ? ` ${when}` : ''}`;
    case 'min_rest':
      return `${who}: לפחות ${formatHours(c.value)} שעות מנוחה בין משמרות${when ? ` ${when}` : ''}`;
    case 'custom':
      return c.originalText ? `${who}: ${c.originalText}` : `${who}: אילוץ חופשי`;
  }
}

export function describeWho(c: Pick<Constraint, 'soldierId' | 'platoonId' | 'minCommanderLevel'>, data: DescribeData): string {
  if (c.soldierId) return soldierName(data, c.soldierId);
  const platoon = c.platoonId ? data.platoons.find((p) => p.id === c.platoonId)?.name ?? '?' : undefined;
  const level = c.minCommanderLevel;
  if (level !== undefined && level > 0) {
    const label = level >= 2 ? 'קצינים' : 'מפקדים';
    return platoon ? `${label} ב${platoon}` : label;
  }
  return platoon ? `חיילי ${platoon}` : 'כל החיילים';
}

/** "ב-03/12", "מ-03/12 עד 05/12" or "" (every day). */
export function describeDates(range?: { from: DateStr; to: DateStr }): string {
  if (!range) return '';
  const f = shortDate(range.from);
  return range.from === range.to ? `ב-${f}` : `מ-${f} עד ${shortDate(range.to)}`;
}

function soldierName(data: DescribeData, id: string): string {
  const s = data.soldiers.find((x) => x.id === id);
  return s ? `${s.firstName} ${s.lastName}`.trim() : '(חייל שנמחק)';
}

function shortDate(d: DateStr): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

function formatHours(min?: number): string {
  if (min === undefined) return '?';
  const h = min / 60;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

/** "א, ב או ג" */
function joinHe(items: string[], last: 'ו' | 'או'): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ${last === 'או' ? 'או ' : 'ו'}${items[items.length - 1]}`;
}
