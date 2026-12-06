/**
 * Presence report ("דוח 1"): one row per soldier, one column per date, a code per day.
 *   1      on base
 *   א      home
 *   יוצא   leaves that day (available until Settings.leaveTime)
 *   חוזר   returns that day (available from Settings.returnTime)
 *   other  (0, ר, ש, פ, empty ...) not on base; the code is kept in the note
 *
 * Personal number and phone columns are never read.
 */
import { matchPlatoon, normalizeHe, soldierScore } from '../assistant/match';
import { MIN_PER_DAY, addDays, at, dateToMin } from '../time';
import type { Availability, AvailabilityKind, DateStr, Platoon, Settings, Soldier } from '../types';
import type { SheetRows } from './excel';

export const MEDIC_TAG = 'חובש';
const DRIVERS_PLATOON = 'נהגים';

export interface PresenceRow {
  name: string;
  /** existing soldier the row was matched to, or the new soldier's id */
  soldierId: string;
  status: 'matched' | 'fuzzy' | 'new';
  /** the app's name when it differs from the report's (fuzzy match) */
  appName?: string;
}

export interface PresenceImport {
  from: DateStr;
  to: DateStr;
  rows: PresenceRow[];
  newPlatoons: Platoon[];
  newSoldiers: Soldier[];
  /** existing soldiers that became drivers / medics */
  updatedSoldiers: Soldier[];
  /** not-on-base intervals; ids start with REPORT_PREFIX */
  availability: Availability[];
  /** active soldiers in the app that the report does not list */
  notInReport: Soldier[];
  warnings: string[];
}

export const REPORT_PREFIX = 'rep-';

type Code = 'base' | 'home' | 'leave' | 'return' | 'away';

function codeOf(raw: string): Code {
  const v = raw.trim();
  if (v === '1') return 'base';
  if (v === 'א') return 'home';
  if (v === 'יוצא') return 'leave';
  if (v === 'חוזר') return 'return';
  return 'away';
}

/** Header cell → date. Accepts Excel serials, ISO, and d/m or m/d with 2- or 4-digit years. */
function dateCandidates(cell: unknown): DateStr[] {
  if (typeof cell === 'number' && cell > 30000 && cell < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(cell) * 86_400_000);
    return [d.toISOString().slice(0, 10)];
  }
  const s = String(cell ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return [`${iso[1]}-${iso[2]}-${iso[3]}`];
  const m = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(s);
  if (!m) return [];
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const mk = (mo: number, d: number) =>
    mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  return [mk(Number(m[1]), Number(m[2])), mk(Number(m[2]), Number(m[1]))].filter((x): x is string => !!x);
}

/** Date columns: pick the reading (m/d or d/m) under which the dates run one day apart. */
function dateColumns(header: unknown[]): Array<{ col: number; date: DateStr }> {
  const cells = header.map((c, col) => ({ col, cands: dateCandidates(c) })).filter((x) => x.cands.length);
  if (!cells.length) return [];
  for (const pick of [0, 1]) {
    const out = cells.map((x) => ({ col: x.col, date: x.cands[Math.min(pick, x.cands.length - 1)] }));
    if (out.every((x, i) => i === 0 || addDays(out[i - 1].date, 1) === x.date)) return out;
  }
  return cells.map((x) => ({ col: x.col, date: x.cands[0] }));
}

export function importPresence(
  rows: SheetRows,
  existing: { soldiers: Soldier[]; platoons: Platoon[]; settings: Pick<Settings, 'leaveTime' | 'returnTime'> },
): PresenceImport {
  const warnings: string[] = [];
  const headerIdx = rows.findIndex((r) => r.some((c) => String(c).trim() === 'שם פרטי') && r.some((c) => String(c).trim() === 'שם משפחה'));
  if (headerIdx < 0) throw new Error('לא נמצאה שורת כותרות עם ״שם פרטי״ ו״שם משפחה״.');
  const header = rows[headerIdx];
  const colOf = (...names: string[]) => header.findIndex((c) => names.includes(String(c).trim()));
  const cFirst = colOf('שם פרטי');
  const cLast = colOf('שם משפחה');
  const cPlatoon = colOf('מחלקה');
  const cRole = colOf('דמ"ח', 'דמ״ח', 'תפקיד');
  const days = dateColumns(header);
  if (!days.length) throw new Error('לא נמצאו עמודות תאריכים בשורת הכותרות.');

  const platoons = [...existing.platoons];
  const newPlatoons: Platoon[] = [];
  const soldiers = [...existing.soldiers];
  const newSoldiers: Soldier[] = [];
  const updated = new Map<string, Soldier>();
  const out: PresenceRow[] = [];
  const availability: Availability[] = [];
  const seen = new Set<string>();

  const platoonFor = (raw: string): Platoon => {
    const m = matchPlatoon(raw, platoons);
    if (m.kind === 'one') return m.item;
    const name = raw.replace(/^מחלקה\s*/, 'מ-').trim() || 'ללא מחלקה';
    const p: Platoon = { id: name, name, countInAvailability: true };
    platoons.push(p);
    newPlatoons.push(p);
    return p;
  };

  for (const r of rows.slice(headerIdx + 1)) {
    const first = String(r[cFirst] ?? '').trim();
    const last = String(r[cLast] ?? '').trim();
    if (!first && !last) continue;
    const name = `${first} ${last}`.trim();
    const platoonRaw = cPlatoon >= 0 ? String(r[cPlatoon] ?? '').trim() : '';
    const isDriverRow = normalizeHe(platoonRaw) === normalizeHe(DRIVERS_PLATOON);
    const isMedic = cRole >= 0 && normalizeHe(String(r[cRole] ?? '')) === normalizeHe(MEDIC_TAG);

    // exact name first (same platoon wins between namesakes), then a single close match in the same platoon
    const platoon = isDriverRow ? undefined : platoonRaw ? platoonFor(platoonRaw) : undefined;
    const exact = soldiers.filter((s) => soldierScore(name, s) === 100);
    let soldier = exact.find((s) => !platoon || s.platoonId === platoon.id) ?? (exact.length === 1 ? exact[0] : undefined);
    let status: PresenceRow['status'] = 'matched';
    if (!soldier) {
      const close = soldiers
        .map((s) => ({ s, sc: soldierScore(name, s) }))
        .filter((x) => x.sc >= 40 && (!platoon || x.s.platoonId === platoon.id)) // every name part matches, at most one typo each
        .sort((a, b) => b.sc - a.sc);
      if (close.length === 1 || (close.length > 1 && close[0].sc > close[1].sc)) {
        soldier = close[0].s;
        status = 'fuzzy';
      }
    }
    if (!soldier) {
      const p = platoon ?? platoonFor(isDriverRow ? DRIVERS_PLATOON : platoonRaw || 'ללא מחלקה');
      soldier = {
        id: `${p.name}|${first}|${last}`,
        firstName: first,
        lastName: last,
        platoonId: p.id,
        commanderLevel: 0,
        isDriver: false,
        qualifications: [],
        active: true,
      };
      soldiers.push(soldier);
      newSoldiers.push(soldier);
      status = 'new';
    }
    if (seen.has(soldier.id)) {
      warnings.push(`${name} מופיע/ה בדוח יותר מפעם אחת; נלקחה השורה הראשונה.`);
      continue;
    }
    seen.add(soldier.id);

    // driver / medic flags
    const wantDriver = isDriverRow && !soldier.isDriver;
    const wantMedic = isMedic && !soldier.qualifications.includes(MEDIC_TAG);
    if (wantDriver || wantMedic) {
      const next = { ...soldier, isDriver: soldier.isDriver || isDriverRow, qualifications: wantMedic ? [...soldier.qualifications, MEDIC_TAG] : soldier.qualifications };
      const ni = newSoldiers.findIndex((s) => s.id === next.id);
      if (ni >= 0) newSoldiers[ni] = next;
      else updated.set(next.id, next);
      soldiers[soldiers.findIndex((s) => s.id === next.id)] = next;
    }

    out.push({ name, soldierId: soldier.id, status, appName: status === 'fuzzy' ? `${soldier.firstName} ${soldier.lastName}` : undefined });

    // day codes → not-on-base intervals, merged when they touch
    let open: Availability | null = null;
    const close = () => {
      if (open) availability.push(open);
      open = null;
    };
    for (const { col, date } of days) {
      const raw = String(r[col] ?? '').trim();
      const code = codeOf(raw);
      const dayFrom = dateToMin(date);
      const seg: { from: number; to: number; kind: AvailabilityKind; note: string } | null =
        code === 'base'
          ? null
          : code === 'leave'
            ? { from: at(date, existing.settings.leaveTime), to: dayFrom + MIN_PER_DAY, kind: 'home', note: 'בבית' }
            : code === 'return'
              ? { from: dayFrom, to: at(date, existing.settings.returnTime), kind: 'home', note: 'בבית' }
              : code === 'home'
                ? { from: dayFrom, to: dayFrom + MIN_PER_DAY, kind: 'home', note: 'בבית' }
                : { from: dayFrom, to: dayFrom + MIN_PER_DAY, kind: 'other', note: raw ? `לא במוצב (${raw})` : 'לא במוצב' };
      const o = open as Availability | null;
      if (seg && o && o.to === seg.from && o.kind === seg.kind && o.note === `דוח נוכחות: ${seg.note}`) o.to = seg.to;
      else {
        close();
        if (seg)
          open = { id: `${REPORT_PREFIX}${soldier.id}-${seg.from}`, soldierId: soldier.id, from: seg.from, to: seg.to, kind: seg.kind, note: `דוח נוכחות: ${seg.note}` };
      }
      if (code === 'return') close(); // back from 11:00
    }
    close();
  }

  // only platoons the report covers (HQ platoons are usually not in it)
  const reportPlatoons = new Set(existing.soldiers.filter((s) => seen.has(s.id)).map((s) => s.platoonId));
  const notInReport = existing.soldiers.filter((s) => s.active && !seen.has(s.id) && reportPlatoons.has(s.platoonId));
  return {
    from: days[0].date,
    to: days[days.length - 1].date,
    rows: out,
    newPlatoons,
    newSoldiers,
    updatedSoldiers: [...updated.values()],
    availability,
    notInReport,
    warnings,
  };
}
