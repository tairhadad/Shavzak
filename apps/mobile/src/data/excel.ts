/**
 * Read the legacy workbook picked by the user and turn it into app data.
 */
import { importWorkbook, type SheetRows, type WorkbookImport } from '@shavzak/scheduler';
import * as XLSX from 'xlsx';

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
