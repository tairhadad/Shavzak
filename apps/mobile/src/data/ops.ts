/**
 * Pure operations on AppData. The store calls these; tests call them directly.
 */
import {
  assignManually,
  generateShifts,
  publicationPeriod,
  solve,
  swapAssignments,
  type Assignment,
  type Constraint,
  type ResolveData,
  type ResolvedAction,
  type Availability,
  type Period,
  type Platoon,
  type Shift,
  type Soldier,
  type SolveResult,
  type Task,
  type WorkbookImport,
} from '@shavzak/scheduler';
import { periodKey, type AppData, type ScheduleRecord } from './model';

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------- import ----------

/** Replace roster, tasks and availability with the workbook's; existing schedules are dropped. */
export function applyImport(data: AppData, imp: WorkbookImport): AppData {
  return {
    ...data,
    platoons: imp.platoons,
    soldiers: imp.soldiers,
    tasks: imp.tasks,
    availability: imp.availability,
    constraints: imp.constraints,
    settings: { ...data.settings, dayStart: imp.settings.dayStart, displaySlotMin: imp.settings.displaySlotMin, availabilityCountTaskId: imp.settings.availabilityCountTaskId },
    schedules: {},
  };
}

// ---------- roster ----------

export function upsertSoldier(data: AppData, s: Soldier): AppData {
  const exists = data.soldiers.some((x) => x.id === s.id);
  return { ...data, soldiers: exists ? data.soldiers.map((x) => (x.id === s.id ? s : x)) : [...data.soldiers, s] };
}

/** Delete if never assigned; otherwise mark inactive so history keeps its names. */
export function removeSoldier(data: AppData, id: string): AppData {
  const used = Object.values(data.schedules).some((r) => r.assignments.some((a) => a.soldierId === id));
  if (used) return { ...data, soldiers: data.soldiers.map((s) => (s.id === id ? { ...s, active: false } : s)) };
  return {
    ...data,
    soldiers: data.soldiers.filter((s) => s.id !== id),
    availability: data.availability.filter((a) => a.soldierId !== id),
  };
}

export function addPlatoon(data: AppData, name: string): { data: AppData; platoon: Platoon } {
  const existing = data.platoons.find((p) => p.name === name.trim());
  if (existing) return { data, platoon: existing };
  const platoon: Platoon = { id: newId('p'), name: name.trim(), countInAvailability: true };
  return { data: { ...data, platoons: [...data.platoons, platoon] }, platoon };
}

export function updatePlatoon(data: AppData, p: Platoon): AppData {
  return { ...data, platoons: data.platoons.map((x) => (x.id === p.id ? p : x)) };
}

// ---------- tasks ----------

export function sortedTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => a.order - b.order);
}

export function upsertTask(data: AppData, t: Task): AppData {
  const exists = data.tasks.some((x) => x.id === t.id);
  const order = exists ? t.order : Math.max(-1, ...data.tasks.map((x) => x.order)) + 1;
  const task = { ...t, order };
  return { ...data, tasks: exists ? data.tasks.map((x) => (x.id === t.id ? task : x)) : [...data.tasks, task] };
}

export function duplicateTask(data: AppData, id: string): AppData {
  const t = data.tasks.find((x) => x.id === id);
  if (!t) return data;
  let name = `${t.name} (עותק)`;
  for (let i = 2; data.tasks.some((x) => x.name === name); i++) name = `${t.name} (עותק ${i})`;
  return upsertTask(data, { ...t, id: newId('task'), name });
}

/** Move a task one place up (-1) or down (+1) in the print order. */
export function moveTask(data: AppData, id: string, dir: -1 | 1): AppData {
  const list = sortedTasks(data.tasks);
  const i = list.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return data;
  [list[i], list[j]] = [list[j], list[i]];
  return { ...data, tasks: list.map((t, k) => ({ ...t, order: k })) };
}

export function removeTask(data: AppData, id: string): AppData {
  const used = Object.values(data.schedules).some((r) => r.shifts.some((s) => s.taskId === id));
  if (used) return { ...data, tasks: data.tasks.map((t) => (t.id === id ? { ...t, disabled: true } : t)) };
  return { ...data, tasks: data.tasks.filter((t) => t.id !== id) };
}

export function isTaskNameTaken(data: AppData, name: string, exceptId?: string): boolean {
  return data.tasks.some((t) => t.id !== exceptId && t.name.trim() === name.trim());
}

// ---------- availability ----------

export function addAvailability(data: AppData, items: Omit<Availability, 'id'>[]): AppData {
  return { ...data, availability: [...data.availability, ...items.map((a) => ({ ...a, id: newId('av') }))] };
}

export function removeAvailability(data: AppData, id: string): AppData {
  return { ...data, availability: data.availability.filter((a) => a.id !== id) };
}

/** Availability entries touching [from, to). */
export function availabilityIn(data: AppData, from: number, to: number): Availability[] {
  return data.availability.filter((a) => a.from < to && a.to > from);
}

// ---------- schedules ----------

export function getOrCreateSchedule(data: AppData, period: Period): ScheduleRecord {
  const key = periodKey(period);
  return (
    data.schedules[key] ?? {
      key,
      period,
      shifts: generateShifts(data.tasks, period.from, period.to, data.settings),
      assignments: [],
      status: 'draft',
      version: 0,
      updatedAt: Date.now(),
      unfilled: [],
    }
  );
}

export function scheduleForDay(data: AppData, day: string): ScheduleRecord {
  return getOrCreateSchedule(data, publicationPeriod(day, data.settings));
}

function putSchedule(data: AppData, rec: ScheduleRecord): AppData {
  return { ...data, schedules: { ...data.schedules, [rec.key]: { ...rec, updatedAt: Date.now() } } };
}

/** Earlier schedules (up to 7 days back) for rest and fairness. */
export function historyFor(data: AppData, period: Period): { shifts: Shift[]; assignments: Assignment[] } {
  const since = period.from - 7 * 24 * 60;
  const recs = Object.values(data.schedules).filter((r) => r.period.to <= period.from && r.period.to > since);
  return { shifts: recs.flatMap((r) => r.shifts), assignments: recs.flatMap((r) => r.assignments) };
}

/** Schedules after this one (their assignments also limit rest). */
function futureFor(data: AppData, period: Period): { shifts: Shift[]; assignments: Assignment[] } {
  const recs = Object.values(data.schedules).filter((r) => r.period.from >= period.to && r.period.from < period.to + 2 * 24 * 60);
  return { shifts: recs.flatMap((r) => r.shifts), assignments: recs.flatMap((r) => r.assignments) };
}

/** All shifts/assignments around a schedule, for validation and the cell picker. */
export function contextFor(data: AppData, rec: ScheduleRecord): { shifts: Shift[]; assignments: Assignment[] } {
  const h = historyFor(data, rec.period);
  const f = futureFor(data, rec.period);
  return { shifts: [...h.shifts, ...rec.shifts, ...f.shifts], assignments: [...h.assignments, ...rec.assignments, ...f.assignments] };
}

/**
 * Run the solver for a period. Shifts are regenerated from the current tasks; locked
 * assignments whose shift still exists are kept, the rest are re-planned.
 */
export function runSolve(data: AppData, period: Period, seed = 1): { data: AppData; result: SolveResult } {
  const rec = getOrCreateSchedule(data, period);
  const shifts = generateShifts(data.tasks, period.from, period.to, data.settings);
  const ids = new Set(shifts.map((s) => s.id));
  const kept = rec.assignments.filter((a) => ids.has(a.shiftId));
  const h = historyFor(data, period);
  const f = futureFor(data, period);
  const result = solve(
    {
      platoons: data.platoons,
      soldiers: data.soldiers,
      tasks: data.tasks,
      availability: data.availability,
      constraints: data.constraints,
      settings: data.settings,
      period,
      shifts,
      historyShifts: [...h.shifts, ...f.shifts],
      assignments: [...h.assignments, ...f.assignments, ...kept],
    },
    { seed, timeLimitMs: 5000 },
  );
  const next: ScheduleRecord = {
    ...rec,
    shifts,
    assignments: result.assignments,
    unfilled: result.unfilled.map((u) => u.message),
    status: 'draft',
  };
  return { data: putSchedule(data, next), result };
}

export function updateAssignments(data: AppData, key: string, fn: (rec: ScheduleRecord) => Assignment[]): AppData {
  const rec = data.schedules[key];
  if (!rec) return data;
  return putSchedule(data, { ...rec, assignments: fn(rec), status: 'draft' });
}

export function manualAssign(data: AppData, rec: ScheduleRecord, shiftId: string, soldierId: string): AppData {
  const base = data.schedules[rec.key] ? data : putSchedule(data, rec);
  return updateAssignments(base, rec.key, (r) => assignManually(data, r.shifts, r.assignments, shiftId, soldierId));
}

export function unassign(data: AppData, key: string, assignmentId: string): AppData {
  return updateAssignments(data, key, (r) => r.assignments.filter((a) => a.id !== assignmentId));
}

export function toggleLock(data: AppData, key: string, assignmentId: string): AppData {
  return updateAssignments(data, key, (r) => r.assignments.map((a) => (a.id === assignmentId ? { ...a, locked: !a.locked } : a)));
}

export function setNote(data: AppData, key: string, assignmentId: string, note: string): AppData {
  return updateAssignments(data, key, (r) => r.assignments.map((a) => (a.id === assignmentId ? { ...a, note: note.trim() || undefined } : a)));
}

export function swap(data: AppData, key: string, aId: string, bId: string): AppData {
  return updateAssignments(data, key, (r) => swapAssignments(r.assignments, aId, bId));
}

export function publish(data: AppData, key: string): AppData {
  const rec = data.schedules[key];
  if (!rec) return data;
  return { ...data, schedules: { ...data.schedules, [key]: { ...rec, status: 'published', version: rec.version + 1, publishedAt: Date.now(), updatedAt: Date.now() } } };
}

// ---------- constraints ----------

export function upsertConstraint(data: AppData, c: Constraint): AppData {
  const exists = data.constraints.some((x) => x.id === c.id);
  return { ...data, constraints: exists ? data.constraints.map((x) => (x.id === c.id ? c : x)) : [...data.constraints, c] };
}

export function removeConstraint(data: AppData, id: string): AppData {
  return { ...data, constraints: data.constraints.filter((c) => c.id !== id) };
}

export function setConstraintHard(data: AppData, id: string, hard: boolean): AppData {
  return { ...data, constraints: data.constraints.map((c) => (c.id === id ? { ...c, hard } : c)) };
}

// ---------- AI assistant ----------

/** Everything the assistant resolver needs: data plus every stored shift/assignment. */
export function resolveDataFor(data: AppData): ResolveData {
  const recs = Object.values(data.schedules);
  return {
    platoons: data.platoons,
    soldiers: data.soldiers,
    tasks: data.tasks,
    settings: data.settings,
    availability: data.availability,
    shifts: recs.flatMap((r) => r.shifts),
    assignments: recs.flatMap((r) => r.assignments),
  };
}

function recordWithAssignment(data: AppData, assignmentId: string): ScheduleRecord | undefined {
  return Object.values(data.schedules).find((r) => r.assignments.some((a) => a.id === assignmentId));
}

/** Apply an action the user approved. AI-made constraints keep the original request. */
export function applyResolvedAction(data: AppData, action: ResolvedAction, originalText: string): AppData {
  switch (action.kind) {
    case 'add_constraint':
      return upsertConstraint(data, { ...action.constraint, id: newId('c'), source: 'ai', originalText: action.constraint.originalText ?? originalText });
    case 'set_availability':
      return addAvailability(data, action.items);
    case 'update_task':
      return { ...data, tasks: data.tasks.map((t) => (t.id === action.taskId ? { ...t, ...action.patch } : t)) };
    case 'create_task':
      return upsertTask(data, { ...action.task, id: newId('task'), order: 0 });
    case 'swap': {
      const rec = recordWithAssignment(data, action.aId);
      if (!rec) return data;
      if (action.bId) return swap(data, rec.key, action.aId, action.bId);
      const to = action.replaceWith!;
      return updateAssignments(data, rec.key, (r) =>
        r.assignments.map((a) => (a.id === action.aId ? { ...a, id: `${a.shiftId}#${to}`, soldierId: to, locked: true } : a)),
      );
    }
  }
}

export interface MoveDiff {
  soldierId: string;
  removed: Shift[];
  added: Shift[];
}

/** Who moved between two versions of a schedule. */
export function diffAssignments(before: ScheduleRecord | undefined, after: ScheduleRecord): MoveDiff[] {
  const shiftOf = new Map([...(before?.shifts ?? []), ...after.shifts].map((s) => [s.id, s]));
  const key = (a: Assignment) => `${a.soldierId}@${a.shiftId}`;
  const was = new Set((before?.assignments ?? []).map(key));
  const now = new Set(after.assignments.map(key));
  const per = new Map<string, MoveDiff>();
  const get = (id: string) => per.get(id) ?? per.set(id, { soldierId: id, removed: [], added: [] }).get(id)!;
  for (const a of before?.assignments ?? []) if (!now.has(key(a)) && shiftOf.has(a.shiftId)) get(a.soldierId).removed.push(shiftOf.get(a.shiftId)!);
  for (const a of after.assignments) if (!was.has(key(a))) get(a.soldierId).added.push(shiftOf.get(a.shiftId)!);
  for (const d of per.values()) {
    d.removed.sort((x, y) => x.start - y.start);
    d.added.sort((x, y) => x.start - y.start);
  }
  return [...per.values()];
}
