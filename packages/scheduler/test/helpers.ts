import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { importWorkbook, type SheetRows, type WorkbookImport } from '../src/import/excel';
import { withDefaults } from '../src/settings';
import type { Platoon, SchedulingData, Soldier, Task } from '../src/types';

export const XLSX_PATH = fileURLToPath(new URL('../../../docs/reference/שבצ״ק פלוגה ד׳ סוסיא.xlsx', import.meta.url));
/** The workbook is not in git (soldiers' names); tests that need it are skipped without it. */
export const HAS_REAL_DATA = existsSync(XLSX_PATH);
export const PRESENCE_PATH = fileURLToPath(new URL('../../../docs/reference/דוח 1 לתאיר.xlsx', import.meta.url));

export function readWorkbookRows(path = XLSX_PATH): Record<string, SheetRows> {
  const wb = XLSX.read(readFileSync(path), { type: 'buffer' });
  const out: Record<string, SheetRows> = {};
  for (const name of wb.SheetNames) out[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
  return out;
}

/**
 * The real workbook with the decisions taken for stage 1:
 * drivers are external (requiredDrivers = 0) and כרמל רכוב keeps the same crew all day (per the spec).
 */
export function realData(): WorkbookImport {
  const imp = importWorkbook(readWorkbookRows());
  imp.tasks = imp.tasks.map((t) => ({
    ...t,
    requiredDrivers: 0,
    sameCrewAllDay: t.name === 'כרמל רכוב' ? true : t.sameCrewAllDay,
  }));
  return imp;
}

// ---------- synthetic builders ----------
export const P1: Platoon = { id: 'p1', name: 'מ-1', countInAvailability: true };
export const HQ: Platoon = { id: 'hq', name: 'מפלג', countInAvailability: false };

let n = 0;
export function soldier(partial: Partial<Soldier> = {}): Soldier {
  n++;
  return {
    id: partial.id ?? `s${n}`,
    firstName: partial.firstName ?? `חייל${n}`,
    lastName: partial.lastName ?? 'בדיקה',
    platoonId: 'p1',
    commanderLevel: 0,
    isDriver: false,
    qualifications: [],
    active: true,
    ...partial,
  };
}

export function task(partial: Partial<Task> & { id: string }): Task {
  return {
    name: partial.id,
    shiftDurationMin: 240,
    firstShiftStart: '06:00',
    requiredSoldiers: 1,
    requiredCommanders: 0,
    requiredDrivers: 0,
    showInPrint: true,
    difficultyWeight: 1,
    order: 0,
    ...partial,
  };
}

export function data(partial: Partial<SchedulingData>): SchedulingData {
  return {
    platoons: [P1, HQ],
    soldiers: [],
    tasks: [],
    availability: [],
    constraints: [],
    settings: withDefaults(),
    ...partial,
  };
}

export function team(count: number, partial: Partial<Soldier> = {}): Soldier[] {
  return Array.from({ length: count }, () => soldier(partial));
}
