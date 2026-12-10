/**
 * Text reports to copy into WhatsApp: a platoon's tasks for a day, and the morning presence report.
 */
import { HE_DAYS } from './assistant/resolve';
import { at, clockOf, dayOfWeek, overlaps } from './time';
import type { Assignment, Availability, DateStr, Minute, Platoon, Settings, Shift, Soldier, Task } from './types';

export interface ReportData {
  soldiers: Soldier[];
  platoons: Platoon[];
  tasks: Task[];
  availability: Availability[];
  settings: Pick<Settings, 'dayStart'>;
}

const name = (s: Soldier) => `${s.firstName} ${s.lastName}`.trim();
const dm = (d: DateStr) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dayTitle = (d: DateStr) => `יום ${HE_DAYS[dayOfWeek(d)]} ${dm(d)}`;
const byName = (a: Soldier, b: Soldier) => name(a).localeCompare(name(b), 'he');

/**
 * "משימות מ-5 – יום רביעי 09/12", then per task (in task order) its shifts with hours and names.
 * Only the platoon's soldiers, and no "wake the next one" line.
 */
export function platoonTasksMessage(data: ReportData, shifts: Shift[], assignments: Assignment[], day: DateStr, platoonId: string): string {
  const platoon = data.platoons.find((p) => p.id === platoonId);
  const soldiers = new Map(data.soldiers.map((s) => [s.id, s]));
  const dayShifts = new Map(shifts.filter((s) => s.day === day).map((s) => [s.id, s]));
  const lines = [`משימות ${platoon?.name ?? platoonId} – ${dayTitle(day)}`];
  for (const task of [...data.tasks].sort((a, b) => a.order - b.order)) {
    const rows: string[] = [];
    const list = [...dayShifts.values()].filter((s) => s.taskId === task.id).sort((a, b) => a.start - b.start);
    for (const sh of list) {
      const who = assignments
        .filter((a) => a.shiftId === sh.id && soldiers.get(a.soldierId)?.platoonId === platoonId)
        .sort((a, b) => (a.from ?? sh.start) - (b.from ?? sh.start));
      if (!who.length) continue;
      const names = who.map((a) => {
        const part = (a.from !== undefined && a.from > sh.start ? ` מ-${clockOf(a.from)}` : '') + (a.to !== undefined && a.to < sh.end ? ` עד ${clockOf(a.to)}` : '');
        return name(soldiers.get(a.soldierId)!) + part;
      });
      rows.push(`${clockOf(sh.start)}-${clockOf(sh.end)}: ${names.join(', ')}`);
    }
    if (rows.length) lines.push('', `*${task.name}*`, ...rows);
  }
  if (lines.length === 1) lines.push('', 'אין משימות למחלקה ביום הזה.');
  return lines.join('\n');
}

const KIND_LABEL: Record<Availability['kind'], string> = { home: 'בבית', leave: 'בחופשה', sick: 'גימלים', course: 'בקורס', other: 'לא במוצב' };

/**
 * The morning presence report (06:55): who is on base, with a count; who leaves and who returns
 * today; and the exceptions (sick, course, other). `platoonId` limits it to one platoon.
 */
export function morningReport(data: ReportData, day: DateStr, platoonId?: string, time = '06:55'): string {
  const now: Minute = at(day, time);
  const dayFrom = at(day, '00:00');
  const dayTo = dayFrom + 1440;
  const soldiers = data.soldiers.filter((s) => s.active && (!platoonId || s.platoonId === platoonId));
  const avOf = new Map<string, Availability[]>();
  for (const a of data.availability) avOf.set(a.soldierId, [...(avOf.get(a.soldierId) ?? []), a]);
  const away = (s: Soldier) => (avOf.get(s.id) ?? []).find((a) => a.from <= now && now < a.to);
  const leaving = (s: Soldier) => (avOf.get(s.id) ?? []).find((a) => a.from > now && a.from < dayTo && (a.kind === 'home' || a.kind === 'leave'));
  const returning = (s: Soldier) => (avOf.get(s.id) ?? []).find((a) => a.to >= now && a.to < dayTo && (a.kind === 'home' || a.kind === 'leave') && overlaps(a.from, a.to, dayFrom, dayTo));

  const onBase = soldiers.filter((s) => !away(s)).sort(byName);
  const out = soldiers.filter((s) => leaving(s)).sort(byName);
  const back = soldiers.filter((s) => returning(s)).sort(byName);
  const exceptions = soldiers
    .map((s) => ({ s, a: away(s) }))
    .filter((x) => x.a && x.a.kind !== 'home' && x.a.kind !== 'leave')
    .sort((x, y) => byName(x.s, y.s));
  const platoonName = platoonId ? data.platoons.find((p) => p.id === platoonId)?.name ?? platoonId : 'פלוגה';

  const lines = [`דוח נוכחות ${platoonName} – ${dayTitle(day)} ${time}`, '', `*בבסיס (${onBase.length} מתוך ${soldiers.length})*`];
  const groups = platoonId ? [{ id: platoonId, list: onBase }] : data.platoons.map((p) => ({ id: p.id, list: onBase.filter((s) => s.platoonId === p.id) }));
  for (const g of groups) {
    if (!g.list.length) continue;
    if (!platoonId) lines.push(`${data.platoons.find((p) => p.id === g.id)?.name ?? g.id} (${g.list.length}): ${g.list.map(name).join(', ')}`);
    else lines.push(g.list.map(name).join(', '));
  }
  lines.push('', `*יוצאים היום (${out.length})*`, out.length ? out.map((s) => `${name(s)} ${clockOf(leaving(s)!.from)}`).join(', ') : '—');
  lines.push('', `*חוזרים היום (${back.length})*`, back.length ? back.map((s) => `${name(s)} ${clockOf(returning(s)!.to)}`).join(', ') : '—');
  if (exceptions.length) {
    lines.push('', `*חריגים (${exceptions.length})*`);
    for (const { s, a } of exceptions) lines.push(`${name(s)}: ${a!.note?.replace(/^דוח נוכחות: /, '') || KIND_LABEL[a!.kind]}`);
  }
  return lines.join('\n');
}
