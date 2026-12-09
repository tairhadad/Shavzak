/**
 * Turn a validated tool call into a concrete change (ids, minutes) the user can confirm,
 * or into a clarification question / error. Answers to questions are computed here from the data.
 */
import { describeConstraint } from '../describe';
import { at, clockOf, dateOf, dayOfWeek } from '../time';
import type {
  Assignment,
  Availability,
  AvailabilityKind,
  Constraint,
  Minute,
  Platoon,
  Settings,
  Shift,
  Soldier,
  Task,
  TimeWindow,
} from '../types';
import { matchPlatoon, matchSoldier, matchTask, type Match } from './match';
import type { ToolCall, ToolInput } from './tools';

export interface ResolveData {
  platoons: Platoon[];
  soldiers: Soldier[];
  tasks: Task[];
  settings: Settings;
  /** every stored shift/assignment (all schedules) */
  shifts: Shift[];
  assignments: Assignment[];
  availability: Availability[];
}

export type NewConstraint = Omit<Constraint, 'id' | 'source' | 'originalText'> & { originalText?: string };

export type ResolvedAction =
  | { kind: 'add_constraint'; constraint: NewConstraint }
  | { kind: 'set_availability'; items: Omit<Availability, 'id'>[] }
  | { kind: 'update_task'; taskId: string; patch: Partial<Task> }
  | { kind: 'create_task'; task: Omit<Task, 'id' | 'order'> }
  | { kind: 'swap'; aId: string; bId?: string; replaceWith?: string };

export type Resolution =
  | { kind: 'action'; action: ResolvedAction; summary: string }
  | { kind: 'answer'; text: string }
  | { kind: 'clarify'; question: string; options: string[] }
  | { kind: 'error'; message: string };

export const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const KIND_LABEL: Record<AvailabilityKind, string> = { home: 'בבית', leave: 'חופשה', sick: 'גימלים', course: 'קורס', other: 'לא זמין' };

class Stop extends Error {
  constructor(public readonly res: Resolution) {
    super('stop');
  }
}

export function resolveToolCall(call: ToolCall, data: ResolveData, now: Minute): Resolution {
  try {
    switch (call.name) {
      case 'add_constraint':
        return constraintAction(call.input, data);
      case 'set_availability':
        return availabilityAction(call.input, data);
      case 'update_task':
        return updateTaskAction(call.input, data);
      case 'create_task':
        return createTaskAction(call.input, data);
      case 'swap_assignments':
        return swapAction(call.input, data);
      case 'answer_question':
        return { kind: 'answer', text: answer(call.input, data, now) };
      case 'ask_clarification':
        return { kind: 'clarify', question: call.input.question, options: call.input.options ?? [] };
    }
  } catch (e) {
    if (e instanceof Stop) return e.res;
    throw e;
  }
}

// ---------- name resolution ----------

const fullName = (s: Pick<Soldier, 'firstName' | 'lastName'>) => `${s.firstName} ${s.lastName}`.trim();

function one<T>(m: Match<T>, query: string, what: string, label: (x: T) => string): T {
  if (m.kind === 'one') return m.item;
  if (m.kind === 'many') throw new Stop({ kind: 'clarify', question: `ל${what} "${query}" התכוונת?`, options: m.items.slice(0, 6).map(label) });
  throw new Stop({ kind: 'error', message: `לא מצאתי ${what} בשם "${query}".` });
}

function soldier(query: string, data: ResolveData): Soldier {
  const active = data.soldiers.filter((s) => s.active);
  const m = matchSoldier(query, active);
  return one(m.kind === 'none' ? matchSoldier(query, data.soldiers) : m, query, 'איזה חייל', fullName);
}

function task(query: string, data: ResolveData): Task {
  return one(matchTask(query, data.tasks), query, 'איזו משימה', (t) => t.name);
}

function platoon(query: string, data: ResolveData): Platoon {
  return one(matchPlatoon(query, data.platoons), query, 'איזו מחלקה', (p) => p.name);
}

function window(from?: string, to?: string): TimeWindow | undefined {
  if (!from && !to) return undefined;
  if (!from || !to) throw new Stop({ kind: 'clarify', question: 'מאיזו שעה ועד איזו שעה?', options: [] });
  return { from, to };
}

// ---------- actions ----------

function constraintAction(i: ToolInput<'add_constraint'>, data: ResolveData): Resolution {
  const c: NewConstraint = { type: i.type, hard: i.hard };
  if (i.soldier) c.soldierId = soldier(i.soldier, data).id;
  else {
    if (i.platoon) c.platoonId = platoon(i.platoon, data).id;
    if (i.min_commander_level) c.minCommanderLevel = i.min_commander_level;
  }
  if (i.type === 'pair_apart' || i.type === 'pair_together') {
    if (!c.soldierId || !i.other_soldier) throw new Stop({ kind: 'error', message: 'אילוץ זוג צריך שני חיילים.' });
    c.otherSoldierId = soldier(i.other_soldier, data).id;
    if (c.otherSoldierId === c.soldierId) throw new Stop({ kind: 'error', message: 'שני החיילים באילוץ הם אותו חייל.' });
  }
  if (i.tasks?.length) c.taskIds = [...new Set(i.tasks.map((t) => task(t, data).id))];
  if ((i.type === 'cannot_task' || i.type === 'only_task') && !c.taskIds?.length) {
    throw new Stop({ kind: 'clarify', question: 'באיזו משימה מדובר?', options: data.tasks.filter((t) => !t.disabled).slice(0, 6).map((t) => t.name) });
  }
  c.timeWindow = window(i.time_from, i.time_to);
  if (i.type === 'cannot_time' && !c.timeWindow) throw new Stop({ kind: 'clarify', question: 'באילו שעות?', options: [] });
  if (i.type === 'max_shifts_per_day') {
    if (!i.value || !Number.isInteger(i.value)) throw new Stop({ kind: 'clarify', question: 'כמה משמרות ביום לכל היותר?', options: ['1', '2'] });
    c.value = i.value;
  }
  if (i.type === 'min_rest') {
    if (!i.value) throw new Stop({ kind: 'clarify', question: 'כמה שעות מנוחה לפחות?', options: ['6', '8'] });
    c.value = Math.round(i.value * 60);
  }
  if (i.type === 'custom') c.originalText = i.description;
  if (i.date_from || i.date_to) {
    const from = i.date_from ?? i.date_to!;
    const to = i.date_to ?? from;
    if (to < from) throw new Stop({ kind: 'error', message: 'תאריך הסיום לפני תאריך ההתחלה.' });
    c.dateRange = { from, to };
  } else if (!i.every_day && (c.timeWindow || c.type === 'cannot_task')) {
    // the spec: never guess "every day" vs "tomorrow"
    throw new Stop({ kind: 'clarify', question: 'כל יום או רק מחר?', options: ['כל יום, עד ביטול', 'רק מחר'] });
  }
  const sentence = describeConstraint({ ...c, id: '', source: 'ai' }, data);
  const scope = c.dateRange ? '' : ', כל יום עד ביטול';
  return { kind: 'action', action: { kind: 'add_constraint', constraint: c }, summary: `להוסיף אילוץ: ${sentence}${scope} (${c.hard ? 'חובה' : 'העדפה'}).` };
}

function availabilityAction(i: ToolInput<'set_availability'>, data: ResolveData): Resolution {
  let people: Soldier[];
  let who: string;
  if (i.soldiers?.length) {
    people = [...new Map(i.soldiers.map((q) => soldier(q, data)).map((s) => [s.id, s])).values()];
    who = people.map(fullName).join(', ');
  } else if (i.platoon) {
    const p = platoon(i.platoon, data);
    people = data.soldiers.filter((s) => s.active && s.platoonId === p.id);
    who = `כל ${p.name} (${people.length} חיילים)`;
  } else throw new Stop({ kind: 'clarify', question: 'מי יוצא?', options: [] });
  if (!people.length) throw new Stop({ kind: 'error', message: 'אין חיילים פעילים לסמן.' });
  const from = at(i.leave_date, i.leave_time ?? data.settings.leaveTime);
  const to = at(i.return_date, i.return_time ?? data.settings.returnTime);
  if (to <= from) throw new Stop({ kind: 'error', message: 'החזרה חייבת להיות אחרי היציאה.' });
  const items = people.map((s) => ({ soldierId: s.id, from, to, kind: i.kind, note: i.note }));
  return {
    kind: 'action',
    action: { kind: 'set_availability', items },
    summary: `לסמן ${KIND_LABEL[i.kind]}: ${who}, מ${instant(from)} עד ${instant(to)}.`,
  };
}

function taskPatch(i: Partial<ToolInput<'create_task'>>): { patch: Partial<Task>; changes: string[] } {
  const patch: Partial<Task> = {};
  const changes: string[] = [];
  if (i.shift_duration_hours !== undefined) {
    patch.shiftDurationMin = Math.round(i.shift_duration_hours * 60);
    changes.push(`משמרות של ${i.shift_duration_hours} שעות`);
  }
  if (i.first_shift_start) {
    patch.firstShiftStart = i.first_shift_start;
    changes.push(`משמרת ראשונה ב-${i.first_shift_start}`);
  }
  if (i.required_soldiers !== undefined) {
    patch.requiredSoldiers = i.required_soldiers;
    changes.push(`${i.required_soldiers} חיילים`);
  }
  if (i.required_commanders !== undefined) {
    patch.requiredCommanders = i.required_commanders;
    changes.push(`${i.required_commanders} מפקדים`);
  }
  if (i.min_commander_level !== undefined) {
    patch.minCommanderLevel = i.min_commander_level as 1 | 2;
    changes.push(i.min_commander_level === 2 ? 'מפקד ברמת קצין/סמל' : 'מפקד ברמה 1');
  }
  if (i.required_drivers !== undefined) {
    patch.requiredDrivers = i.required_drivers;
    changes.push(`${i.required_drivers} נהגים`);
  }
  if (i.rest_after_hours !== undefined) {
    patch.restAfterMin = Math.round(i.rest_after_hours * 60);
    changes.push(`${i.rest_after_hours} שעות מנוחה אחרי משמרת`);
  }
  const w = window(i.active_from, i.active_to);
  if (w) {
    patch.activeWindow = w;
    changes.push(`פעילה ${w.from}-${w.to}`);
  }
  if (i.show_in_print !== undefined) {
    patch.showInPrint = i.show_in_print;
    changes.push(i.show_in_print ? 'מוצגת ב-PDF' : 'לא מוצגת ב-PDF');
  }
  return { patch, changes };
}

function checkTaskShape(t: Pick<Task, 'requiredSoldiers' | 'requiredCommanders' | 'requiredDrivers'>) {
  if (t.requiredCommanders + t.requiredDrivers > t.requiredSoldiers) {
    throw new Stop({ kind: 'error', message: 'מספר המפקדים והנהגים גדול ממספר החיילים במשמרת.' });
  }
}

function nameTaken(data: ResolveData, name: string, exceptId?: string) {
  return data.tasks.some((t) => t.id !== exceptId && t.name.trim() === name.trim());
}

function updateTaskAction(i: ToolInput<'update_task'>, data: ResolveData): Resolution {
  const t = task(i.task, data);
  const { patch, changes } = taskPatch(i);
  if (i.new_name) {
    if (nameTaken(data, i.new_name, t.id)) throw new Stop({ kind: 'error', message: `כבר יש משימה בשם "${i.new_name}".` });
    patch.name = i.new_name;
    changes.unshift(`שם חדש: ${i.new_name}`);
  }
  if (i.disabled !== undefined) {
    patch.disabled = i.disabled;
    changes.push(i.disabled ? 'מושבתת' : 'פעילה');
  }
  if (!changes.length) throw new Stop({ kind: 'clarify', question: `מה לשנות ב${t.name}?`, options: [] });
  checkTaskShape({ ...t, ...patch });
  return {
    kind: 'action',
    action: { kind: 'update_task', taskId: t.id, patch },
    summary: `לעדכן את ${t.name}: ${changes.join(', ')}. חל על שבצ״קים שישובצו מעכשיו.`,
  };
}

function createTaskAction(i: ToolInput<'create_task'>, data: ResolveData): Resolution {
  if (nameTaken(data, i.name)) throw new Stop({ kind: 'error', message: `כבר יש משימה בשם "${i.name}".` });
  const { patch, changes } = taskPatch(i);
  const t: Omit<Task, 'id' | 'order'> = {
    name: i.name.trim(),
    shiftDurationMin: patch.shiftDurationMin!,
    firstShiftStart: patch.firstShiftStart!,
    requiredSoldiers: patch.requiredSoldiers!,
    requiredCommanders: patch.requiredCommanders ?? 0,
    requiredDrivers: patch.requiredDrivers ?? 0,
    showInPrint: patch.showInPrint ?? true,
    difficultyWeight: 1,
    ...(patch.minCommanderLevel ? { minCommanderLevel: patch.minCommanderLevel } : {}),
    ...(patch.restAfterMin !== undefined ? { restAfterMin: patch.restAfterMin } : {}),
    ...(patch.activeWindow ? { activeWindow: patch.activeWindow } : {}),
  };
  checkTaskShape(t);
  return { kind: 'action', action: { kind: 'create_task', task: t }, summary: `ליצור משימה חדשה "${t.name}": ${changes.join(', ')}.` };
}

function assignmentAt(data: ResolveData, soldierId: string, t: Minute, taskId?: string): Assignment | undefined {
  const shifts = new Map(data.shifts.map((s) => [s.id, s]));
  return data.assignments.find((a) => {
    const s = shifts.get(a.shiftId);
    return a.soldierId === soldierId && s && s.start <= t && t < s.end && (!taskId || s.taskId === taskId);
  });
}

function swapAction(i: ToolInput<'swap_assignments'>, data: ResolveData): Resolution {
  const a = soldier(i.soldier_a, data);
  const b = soldier(i.soldier_b, data);
  if (a.id === b.id) throw new Stop({ kind: 'error', message: 'זה אותו חייל.' });
  const taskId = i.task ? task(i.task, data).id : undefined;
  const t = at(i.date, i.time);
  let first = assignmentAt(data, a.id, t, taskId);
  let [x, y] = [a, b];
  if (!first) {
    first = assignmentAt(data, b.id, t, taskId);
    [x, y] = [b, a];
  }
  if (!first) throw new Stop({ kind: 'error', message: `לא מצאתי משמרת של ${fullName(a)} או ${fullName(b)} ב-${shortDate(i.date)} ${i.time}.` });
  const label = (as: Assignment) => shiftLabel(data, as.shiftId);
  if (i.date_b && i.time_b) {
    const second = assignmentAt(data, y.id, at(i.date_b, i.time_b));
    if (!second) throw new Stop({ kind: 'error', message: `לא מצאתי משמרת של ${fullName(y)} ב-${shortDate(i.date_b)} ${i.time_b}.` });
    return {
      kind: 'action',
      action: { kind: 'swap', aId: first.id, bId: second.id },
      summary: `להחליף: ${fullName(x)} (${label(first)}) עם ${fullName(y)} (${label(second)}). שני השיבוצים יינעלו.`,
    };
  }
  if (data.assignments.some((as) => as.shiftId === first!.shiftId && as.soldierId === y.id)) {
    throw new Stop({ kind: 'error', message: `${fullName(y)} כבר במשמרת הזאת.` });
  }
  return {
    kind: 'action',
    action: { kind: 'swap', aId: first.id, replaceWith: y.id },
    summary: `${fullName(y)} ייכנס במקום ${fullName(x)} ב${label(first)}. השיבוץ יינעל.`,
  };
}

// ---------- answers ----------

function answer(i: ToolInput<'answer_question'>, data: ResolveData, now: Minute): string {
  const today = dateOf(now);
  switch (i.kind) {
    case 'text':
      return i.text ?? '';
    case 'least_rest': {
      const from = i.date_from ? at(i.date_from, data.settings.dayStart) : now - 7 * 24 * 60;
      const to = i.date_to ? at(i.date_to, data.settings.dayStart) + 24 * 60 : now + 24 * 60;
      const rows = leastRest(data, from, to).slice(0, 5);
      if (!rows.length) return 'אין עדיין מספיק משמרות בטווח הזה כדי לחשב מנוחה.';
      return `הכי מעט מנוחה (${shortDate(dateOf(from))}-${shortDate(dateOf(to - 1))}):\n${rows.map((r) => `• ${r.name}: ${hours(r.gap)} שעות`).join('\n')}`;
    }
    case 'free_at': {
      const t = at(i.date ?? today, i.time ?? clockOf(now));
      const free = freeAt(data, t);
      if (!free.length) return `אין חיילים פנויים ב-${shortDate(dateOf(t))} ${clockOf(t)}.`;
      const byPlatoon = new Map<string, string[]>();
      for (const s of free) {
        const p = data.platoons.find((x) => x.id === s.platoonId)?.name ?? '';
        byPlatoon.set(p, [...(byPlatoon.get(p) ?? []), fullName(s)]);
      }
      return `פנויים ב-${shortDate(dateOf(t))} ${clockOf(t)} (${free.length}):\n${[...byPlatoon].map(([p, n]) => `• ${p}: ${n.join(', ')}`).join('\n')}`;
    }
    case 'soldier_schedule': {
      if (!i.soldier) return 'של איזה חייל?';
      const s = soldier(i.soldier, data);
      const from = at(i.date_from ?? today, data.settings.dayStart);
      const to = at(i.date_to ?? dateOf(from + 7 * 24 * 60), data.settings.dayStart) + 24 * 60;
      const shifts = new Map(data.shifts.map((x) => [x.id, x]));
      const mine = data.assignments
        .filter((a) => a.soldierId === s.id)
        .map((a) => shifts.get(a.shiftId))
        .filter((x): x is Shift => !!x && x.end > from && x.start < to)
        .sort((a, b) => a.start - b.start);
      if (!mine.length) return `ל${fullName(s)} אין משמרות בטווח הזה.`;
      return `המשמרות של ${fullName(s)}:\n${mine.map((x) => `• ${shiftLabel(data, x.id)}`).join('\n')}`;
    }
  }
}

export function leastRest(data: ResolveData, from: Minute, to: Minute): Array<{ soldierId: string; name: string; gap: number }> {
  const shifts = new Map(data.shifts.map((s) => [s.id, s]));
  const per = new Map<string, Shift[]>();
  for (const a of data.assignments) {
    const s = shifts.get(a.shiftId);
    if (!s || s.end <= from || s.start >= to) continue;
    per.set(a.soldierId, [...(per.get(a.soldierId) ?? []), s]);
  }
  const rows: Array<{ soldierId: string; name: string; gap: number }> = [];
  for (const [id, list] of per) {
    list.sort((a, b) => a.start - b.start);
    let gap = Infinity;
    for (let k = 1; k < list.length; k++) {
      const g = list[k].start - list[k - 1].end;
      if (g > 0) gap = Math.min(gap, g); // back-to-back blocks (same crew) are one stretch
    }
    const s = data.soldiers.find((x) => x.id === id);
    if (s && gap < Infinity) rows.push({ soldierId: id, name: fullName(s), gap });
  }
  return rows.sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name, 'he'));
}

export function freeAt(data: ResolveData, t: Minute): Soldier[] {
  const shifts = new Map(data.shifts.map((s) => [s.id, s]));
  const busy = new Set(
    data.assignments.filter((a) => {
      const s = shifts.get(a.shiftId);
      return s && s.start <= t && t < s.end;
    }).map((a) => a.soldierId),
  );
  const away = new Set(data.availability.filter((a) => a.from <= t && t < a.to).map((a) => a.soldierId));
  return data.soldiers
    .filter((s) => s.active && !busy.has(s.id) && !away.has(s.id))
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'he'));
}

// ---------- formatting ----------

function shortDate(d: string): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

function instant(t: Minute): string {
  const d = dateOf(t);
  return `${HE_DAYS[dayOfWeek(d)]} ${shortDate(d)} ${clockOf(t)}`;
}

function hours(min: number): string {
  const h = min / 60;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

export function shiftLabel(data: Pick<ResolveData, 'shifts' | 'tasks'>, shiftId: string): string {
  const s = data.shifts.find((x) => x.id === shiftId);
  if (!s) return '?';
  const t = data.tasks.find((x) => x.id === s.taskId);
  return `${t?.name ?? '?'} ${HE_DAYS[dayOfWeek(s.day)]} ${shortDate(s.day)} ${clockOf(s.start)}-${clockOf(s.end)}`;
}

