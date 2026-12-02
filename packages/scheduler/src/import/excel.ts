/**
 * Import of the legacy Excel workbook (שבצ"ק פלוגה).
 *
 * Pure: takes the sheets as arrays of rows (e.g. from SheetJS `sheet_to_json(ws, { header: 1, raw: false })`)
 * so it has no dependency on a spreadsheet library and runs both in tests and in the app.
 */
import { MIN_PER_DAY, addDays, at, formatClock, overlapMin } from '../time';
import { withDefaults } from '../settings';
import type { Assignment, Availability, Constraint, Minute, Platoon, Settings, Shift, Soldier, Task } from '../types';

export type SheetRows = unknown[][];

export interface ControlEntry {
  soldierId: string;
  taskId: string;
  from: Minute;
  to: Minute;
}

export interface WorkbookImport {
  platoons: Platoon[];
  soldiers: Soldier[];
  tasks: Task[];
  settings: Settings;
  availability: Availability[];
  /** the workbook has no constraints sheet; always empty */
  constraints: Constraint[];
  /** task names typed in the Control sheet, merged into continuous ranges */
  controlEntries: ControlEntry[];
  /** first day in the workbook ("YYYY-MM-DD") and number of days */
  startDate: string;
  days: number;
  warnings: string[];
}

const SHEET = {
  soldiers: 'חיילים',
  options: 'GeneralOptions',
  missions: 'MissionList',
  control: 'Control',
};

const UNAVAILABLE = 'לא זמין';

export function importWorkbook(sheets: Record<string, SheetRows>): WorkbookImport {
  const warnings: string[] = [];
  const opt = readOptions(sheets[SHEET.options] ?? []);
  const slotMin = MIN_PER_DAY / opt.slotsPerDay;
  const dayStart = formatClock(opt.dayStartHour * 60);

  // ---- soldiers & platoons ----
  const platoons: Platoon[] = [];
  const soldiers: Soldier[] = [];
  const rows = (sheets[SHEET.soldiers] ?? []).slice(1);
  rows.forEach((r, i) => {
    const platoonName = str(r[0]);
    const firstName = str(r[1]);
    const lastName = str(r[2]);
    if (!platoonName || !firstName) {
      if (firstName || lastName) warnings.push(`שורה ${i + 2} בלשונית חיילים דולגה: חסרה מחלקה או שם ("${firstName} ${lastName}".trim())`);
      return;
    }
    let platoon = platoons.find((p) => p.name === platoonName);
    if (!platoon) {
      platoon = { id: platoonName, name: platoonName, countInAvailability: !opt.excludedPlatoons.includes(platoonName) };
      platoons.push(platoon);
    }
    const level = Number(str(r[3]) || 0);
    soldiers.push({
      id: `${platoonName}|${firstName}|${lastName}`,
      firstName,
      lastName,
      platoonId: platoon.id,
      commanderLevel: (level >= 2 ? 2 : level >= 1 ? 1 : 0) as Soldier['commanderLevel'],
      isDriver: str(r[5]) === 'כן',
      qualifications: [],
      active: str(r[4]) === 'כן',
    });
  });

  // ---- tasks ----
  const tasks: Task[] = [];
  (sheets[SHEET.missions] ?? []).slice(1).forEach((r, i) => {
    const name = str(r[0]);
    if (!name) return;
    const lenSlots = Number(str(r[1]) || 1);
    const startSlot = Number(str(r[2]) || 1);
    const endSlot = Number(str(r[3]) || opt.slotsPerDay);
    const restSlots = str(r[10]);
    const task: Task = {
      id: `task:${name}`,
      name,
      shiftDurationMin: lenSlots * slotMin,
      firstShiftStart: formatClock(opt.dayStartHour * 60 + (startSlot - 1) * slotMin),
      requiredSoldiers: Number(str(r[4]) || 0),
      requiredCommanders: Number(str(r[5]) || 0),
      requiredDrivers: Number(str(r[7]) || 0),
      showInPrint: str(r[8]) === '1',
      difficultyWeight: 1,
      order: i,
      disabled: str(r[11]) !== '1',
    };
    const lvl = Number(str(r[6]) || 0);
    if (lvl >= 1) task.minCommanderLevel = lvl >= 2 ? 2 : 1;
    // the "minimal rest after" column is in slots, like the other duration columns
    if (restSlots) task.restAfterMin = Number(restSlots) * slotMin;
    if (startSlot > 1 || endSlot < opt.slotsPerDay)
      task.activeWindow = {
        from: formatClock(opt.dayStartHour * 60 + (startSlot - 1) * slotMin),
        to: formatClock(opt.dayStartHour * 60 + endSlot * slotMin),
      };
    tasks.push(task);
  });

  const countTask = tasks.find((t) => t.name === opt.availabilityTaskName);
  const settings = withDefaults({ dayStart, displaySlotMin: slotMin, availabilityCountTaskId: countTask?.id });

  // ---- control: availability and existing assignments ----
  const availability: Availability[] = [];
  const controlEntries: ControlEntry[] = [];
  const control = sheets[SHEET.control] ?? [];
  const taskByName = new Map(tasks.map((t) => [t.name, t]));
  const firstDataRow = control.findIndex((r) => str(r[0]).startsWith('שעה'));
  const slotCount = opt.days * opt.slotsPerDay;
  const slotStart = (k: number) => at(addDays(opt.startDate, Math.floor(k / opt.slotsPerDay)), dayStart) + (k % opt.slotsPerDay) * slotMin;
  const unknown = new Set<string>();
  for (const r of control.slice(firstDataRow + 1)) {
    const label = str(r[0]);
    if (!label) continue;
    const soldier = matchSoldier(label, soldiers);
    if (!soldier) continue;
    let k = 0;
    while (k < slotCount) {
      const val = str(r[2 + k]);
      if (!val) {
        k++;
        continue;
      }
      let e = k + 1;
      while (e < slotCount && str(r[2 + e]) === val) e++;
      const from = slotStart(k);
      const to = slotStart(e - 1) + slotMin;
      if (val === UNAVAILABLE) {
        availability.push({ id: `xl-${soldier.id}-${from}`, soldierId: soldier.id, from, to, kind: 'other', note: 'יובא מהאקסל' });
      } else if (taskByName.has(val)) {
        controlEntries.push({ soldierId: soldier.id, taskId: taskByName.get(val)!.id, from, to });
      } else unknown.add(val);
      k = e;
    }
  }
  for (const u of unknown) warnings.push(`ערך לא מוכר בלשונית Control: "${u}"`);

  return { platoons, soldiers, tasks, settings, availability, constraints: [], controlEntries, startDate: opt.startDate, days: opt.days, warnings };
}

/**
 * Turn Control entries into locked assignments: a soldier is assigned to a shift of the
 * same task when his entry covers at least half of it.
 */
export function controlEntriesToAssignments(entries: ControlEntry[], shifts: Shift[]): Assignment[] {
  const out: Assignment[] = [];
  for (const sh of shifts) {
    for (const e of entries) {
      if (e.taskId !== sh.taskId) continue;
      if (overlapMin(e.from, e.to, sh.start, sh.end) * 2 < sh.end - sh.start) continue;
      out.push({ id: `${sh.id}#${e.soldierId}`, shiftId: sh.id, soldierId: e.soldierId, role: 'soldier', locked: true });
    }
  }
  return out;
}

interface Options {
  startDate: string;
  dayStartHour: number;
  slotsPerDay: number;
  days: number;
  excludedPlatoons: string[];
  availabilityTaskName?: string;
}

function readOptions(rows: SheetRows): Options {
  const get = (label: string) => str(rows.find((r) => str(r[0]).startsWith(label))?.[1]);
  const date = get('תאריך התחלה');
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  if (!m) throw new Error(`GeneralOptions: תאריך התחלה לא תקין "${date}"`);
  return {
    startDate: `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`,
    dayStartHour: Number(get('שעת תחילת יום') || 6),
    slotsPerDay: Number(get('סלוטים ביום') || 6),
    days: Number(get('ימים קדימה') || 7),
    excludedPlatoons: get('מחלקות שלא')
      .split(/[,،]/)
      .map((s) => s.trim())
      .filter(Boolean),
    availabilityTaskName: get('משימה לספירה') || undefined,
  };
}

function normalize(s: string): string {
  return s.replace(/[‎‏]/g, '').replace(/\s+/g, ' ').trim();
}

function matchSoldier(label: string, soldiers: Soldier[]): Soldier | undefined {
  const l = normalize(label);
  return soldiers.find((s) => l.startsWith(normalize(`${s.firstName} ${s.lastName} ${s.platoonId}`)));
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return normalize(String(v));
}
