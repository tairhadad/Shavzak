/**
 * Read the legacy workbook picked by the user and turn it into app data.
 */
import { importPresence, importWorkbook, type PresenceImport, type SheetRows, type WorkbookImport } from '@shavzak/scheduler';
import * as XLSX from 'xlsx';
import type { AppData } from './model';

export function parseWorkbook(bytes: ArrayBuffer | Uint8Array): WorkbookImport {
  const wb = XLSX.read(bytes, { type: 'array' });
  const sheets: Record<string, SheetRows> = {};
  for (const name of wb.SheetNames) {
    sheets[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
  }
  const missing = ['חיילים', 'MissionList', 'GeneralOptions'].filter((s) => !sheets[s]);
  if (missing.length) throw new Error(`בקובץ חסרות הלשוניות: ${missing.join(', ')}`);
  return importWorkbook(sheets);
}

/** Read a presence report (דוח 1): the first sheet that has "שם פרטי" and "שם משפחה" headers. */
export function parsePresence(bytes: ArrayBuffer | Uint8Array, data: Pick<AppData, 'soldiers' | 'platoons' | 'settings'>): PresenceImport {
  const wb = XLSX.read(bytes, { type: 'array' });
  for (const name of wb.SheetNames) {
    const rows: SheetRows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
    if (rows.some((r) => r.some((c) => String(c).trim() === 'שם פרטי'))) return importPresence(rows, data);
  }
  throw new Error('לא נמצאה בקובץ טבלה עם ״שם פרטי״ ו״שם משפחה״.');
}
