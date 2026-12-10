/**
 * Printed schedule (שבצ"ק) as HTML, laid out like docs/reference/שבצק 021226.pdf.
 * Pure: no React Native imports, so it can be unit/snapshot tested and reused for preview.
 */
import { at, clockOf, type Assignment, type Minute, type Platoon, type ScheduleNote, type Settings, type Shift, type Soldier, type Task } from '@shavzak/scheduler';
import { dayLabel, fullName, partLabel, platoonColor } from '@/ui/format';

export interface PrintData {
  platoons: Platoon[];
  soldiers: Soldier[];
  tasks: Task[];
  settings: Pick<Settings, 'dayStart'>;
  shifts: Shift[];
  assignments: Assignment[];
  /** printed under the day's tables */
  notes?: ScheduleNote[];
}

export interface PrintOptions {
  /** one A4 page (or more, if it overflows) per day, in this order */
  days: string[];
  /** wall-clock minute of printing: ended shifts show "--", running ones "מ HH:mm" */
  printedAt?: Minute;
  /** show only soldiers of this platoon (blocks without them are dropped) */
  platoonId?: string;
  /** add the day's notes under the table (off by default: only the table) */
  withNotes?: boolean;
  /** @font-face rules for the embedded Hebrew font (see font.ts) */
  fontCss?: string;
}

export const NOTE_BG = '#f4cccc';
const NOTE_FG = '#cc0000';
const FONT_MAX_PT = 11;
const FONT_MIN_PT = 9;
/** A4 portrait minus 10mm margins */
const PAGE_W_MM = 190;
const PAGE_H_MM = 277;
const NAME_COL_PCT = 13;

type Cell =
  | { kind: 'gap'; span: number }
  | { kind: 'shift'; span: number; shift: Shift; header: string; lines: Line[]; bg?: string };
type Line = { text: string; bg?: string; note?: boolean };
interface Block {
  task: Task;
  cells: Cell[];
}
export interface DayLayout {
  /** grid columns per day (6 for 4-hour units) */
  units: number;
  blocks: Block[];
}

export function renderShavzakHtml(data: PrintData, opts: PrintOptions): string {
  const pages = opts.days.map((day) => renderDay(data, day, opts)).join('\n');
  return `<!DOCTYPE html>
<html dir="rtl" lang="he">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>שבצ"ק</title>
<style>
${opts.fontCss ?? ''}
@page { size: A4 portrait; margin: 10mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: 'Heebo', 'Assistant', Arial, 'Noto Sans Hebrew', sans-serif; color: #000; direction: rtl; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: ${PAGE_W_MM}mm; margin: 0 auto; }
.page + .page { page-break-before: always; break-before: page; }
.title { border: 2px solid #000; text-align: center; font-weight: 700; padding: 1mm 0; margin-bottom: 3mm; }
table.block { width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: 3mm; page-break-inside: avoid; break-inside: avoid; }
table.block td { border: 1px solid #000; text-align: center; vertical-align: middle; padding: 0.6mm 0.8mm; overflow-wrap: anywhere; }
table.block td.task { font-weight: 700; border: none; border-left: 2px solid #000; text-align: right; padding-right: 1mm; }
table.block td.gap { border: none; }
table.block td.hours { font-size: 0.95em; }
table.block td.body { line-height: 1.25; }
.line { display: block; }
.line.tint { margin: 0 -0.8mm; padding: 0 0.8mm; }
.note { color: ${NOTE_FG}; }
.empty { text-align: center; color: #555; padding: 10mm 0; }
.notes { border: 1px solid #000; padding: 1mm 2mm; page-break-inside: avoid; break-inside: avoid; }
.notes b { display: block; }
</style>
</head>
<body>
${pages}
</body>
</html>`;
}

function renderDay(data: PrintData, day: string, opts: PrintOptions): string {
  const layout = buildLayout(data, day, opts);
  const font = fontSizeFor(layout);
  const body = layout.blocks.length
    ? layout.blocks.map((b) => renderBlock(b, layout.units)).join('\n')
    : '<div class="empty">אין שיבוצים ליום זה</div>';
  const notes = opts.withNotes ? [...new Map((data.notes ?? []).filter((n) => n.day === day).map((n) => [n.text, n])).values()] : [];
  const notesHtml = notes.length ? `
<div class="notes"><b>הערות</b>${notes.map((n) => `<div>${esc(n.text)}</div>`).join('')}</div>` : '';
  return `<section class="page" style="font-size:${font}pt">
<div class="title">${esc(dayLabel(day))}</div>
${body}${notesHtml}
</section>`;
}

// ---------- layout ----------

/** Grid unit in minutes: 4 hours unless some shift boundary needs a finer one. */
export function gridUnit(dayFrom: Minute, shifts: Shift[], baseMin = 240): number {
  let g = baseMin;
  for (const s of shifts) {
    g = gcd(g, mod(s.start - dayFrom, 1440));
    g = gcd(g, mod(s.end - dayFrom, 1440));
  }
  return Math.max(g, 5);
}

export function buildLayout(data: PrintData, day: string, opts: PrintOptions): DayLayout {
  const dayFrom = at(day, data.settings.dayStart);
  const dayTo = dayFrom + 1440;
  const tasks = [...data.tasks].filter((t) => t.showInPrint).sort((a, b) => a.order - b.order);
  const taskIds = new Set(tasks.map((t) => t.id));
  // shifts that run into the day count too (כרמל רכוב 14:00-14:00 shows yesterday's crew until 14:00)
  const shifts = dedupeShifts(data.shifts).filter((s) => s.start < dayTo && s.end > dayFrom && taskIds.has(s.taskId));
  const unit = gridUnit(dayFrom, shifts);
  const units = 1440 / unit;

  const soldiers = new Map(data.soldiers.map((s) => [s.id, s]));
  const platoons = new Map(data.platoons.map((p) => [p.id, p]));
  const byShift = new Map<string, Assignment[]>();
  for (const a of data.assignments) {
    if (opts.platoonId && soldiers.get(a.soldierId)?.platoonId !== opts.platoonId) continue;
    byShift.set(a.shiftId, [...(byShift.get(a.shiftId) ?? []), a]);
  }

  const blocks: Block[] = [];
  for (const task of tasks) {
    const list = shifts.filter((s) => s.taskId === task.id).sort((a, b) => a.start - b.start);
    if (!list.length) continue;
    if (opts.platoonId && !list.some((s) => byShift.get(s.id)?.length)) continue;
    const cells: Cell[] = [];
    let pos = 0; // in units from dayFrom
    for (const s of list) {
      const from = Math.max(0, Math.round((Math.max(s.start, dayFrom) - dayFrom) / unit));
      const to = Math.min(units, Math.round((Math.min(s.end, dayTo) - dayFrom) / unit));
      if (from < pos || to <= from) continue; // overlapping / outside the day
      if (from > pos) cells.push({ kind: 'gap', span: from - pos });
      // only this day's part: 14:00-14:00 prints as 14:00-06:00 today and 06:00-14:00 tomorrow
      const part: Shift = { ...s, start: Math.max(s.start, dayFrom), end: Math.min(s.end, dayTo) };
      const holders = (byShift.get(s.id) ?? []).filter((x) => (x.from ?? s.start) < part.end && (x.to ?? s.end) > part.start);
      cells.push(shiftCell(part, to - from, holders, soldiers, platoons, data.platoons, opts.printedAt));
      pos = to;
    }
    if (pos < units) cells.push({ kind: 'gap', span: units - pos });
    blocks.push({ task, cells });
  }
  return { units, blocks };
}

function shiftCell(
  shift: Shift,
  span: number,
  list: Assignment[],
  soldiers: Map<string, Soldier>,
  platoons: Map<string, Platoon>,
  allPlatoons: Platoon[],
  printedAt?: Minute,
): Cell {
  const running = printedAt !== undefined && shift.start < printedAt && printedAt < shift.end;
  const ended = printedAt !== undefined && shift.end <= printedAt;
  const header = running ? `מ ${clockOf(printedAt)}` : `${clockOf(shift.start)}-${clockOf(shift.end)}`;
  if (ended || !list.length) return { kind: 'shift', span, shift, header, lines: [{ text: '--' }] };

  const sorted = [...list].sort((a, b) => roleRank(a) - roleRank(b) || (a.from ?? shift.start) - (b.from ?? shift.start));
  const notes = [...new Set(sorted.filter((a) => a.note).map((a) => a.note!))];
  const lines: Line[] = notes.map((text) => ({ text, bg: NOTE_BG, note: true }));
  for (const a of sorted) {
    if (a.note) continue;
    const s = soldiers.get(a.soldierId);
    if (!s) continue;
    const p = platoons.get(s.platoonId);
    const name = p ? `${fullName(s)} ${p.name}` : fullName(s);
    lines.push({ text: name + partLabel(a, shift), bg: platoonColor(allPlatoons, s.platoonId) });
  }
  const bgs = new Set(lines.map((l) => l.bg));
  // one colour for the whole cell when every line shares it, like the sample
  if (bgs.size === 1) {
    const bg = lines[0]?.bg;
    return { kind: 'shift', span, shift, header, lines: lines.map((l) => ({ ...l, bg: undefined })), bg };
  }
  return { kind: 'shift', span, shift, header, lines };
}

function dedupeShifts(list: Shift[]): Shift[] {
  const m = new Map<string, Shift>();
  for (const s of list) if (!m.has(s.id)) m.set(s.id, s);
  return [...m.values()];
}

function roleRank(a: Assignment): number {
  return a.role === 'commander' ? 0 : a.role === 'driver' ? 1 : 2;
}

function renderBlock(b: Block, units: number): string {
  const colW = (100 - NAME_COL_PCT) / units;
  const cols = `<colgroup><col style="width:${NAME_COL_PCT}%" />${`<col style="width:${colW.toFixed(4)}%" />`.repeat(units)}</colgroup>`;
  const head = b.cells
    .map((c) => (c.kind === 'gap' ? `<td class="gap" colspan="${c.span}"></td>` : `<td class="hours" colspan="${c.span}"><span dir="ltr">${esc(c.header)}</span></td>`))
    .join('');
  const body = b.cells
    .map((c) => {
      if (c.kind === 'gap') return `<td class="gap" colspan="${c.span}"></td>`;
      const style = c.bg ? ` style="background:${c.bg}"` : '';
      const lines = c.lines
        .map((l) => {
          const cls = ['line', l.bg ? 'tint' : '', l.note ? 'note' : ''].filter(Boolean).join(' ');
          const st = l.bg ? ` style="background:${l.bg}"` : '';
          return `<span class="${cls}"${st}>${esc(l.text)}</span>`;
        })
        .join('');
      return `<td class="body" colspan="${c.span}"${style}>${lines}</td>`;
    })
    .join('');
  return `<table class="block">${cols}<tr><td class="task" rowspan="2">${esc(b.task.name)}</td>${head}</tr><tr>${body}</tr></table>`;
}

// ---------- font size ----------

/**
 * Pick the largest font (11pt down to 9pt) at which the day is estimated to fit one page.
 * Below 9pt we stop shrinking and let blocks flow to the next page (never split inside one).
 */
export function fontSizeFor(layout: DayLayout): number {
  for (let pt = FONT_MAX_PT; pt >= FONT_MIN_PT; pt -= 0.5) {
    if (estimateHeightMm(layout, pt) <= PAGE_H_MM) return pt;
  }
  return FONT_MIN_PT;
}

export function estimateHeightMm({ units, blocks }: DayLayout, pt: number): number {
  const lineMm = pt * 0.3528 * 1.3;
  const charMm = pt * 0.3528 * 0.5;
  const unitMm = (PAGE_W_MM * (100 - NAME_COL_PCT)) / 100 / units;
  let h = lineMm + 2 + 3; // title + border + gap
  for (const b of blocks) {
    let bodyLines = 1;
    for (const c of b.cells) {
      if (c.kind !== 'shift') continue;
      const perLine = Math.max(4, Math.floor((c.span * unitMm - 1.6) / charMm));
      const n = c.lines.reduce((sum, l) => sum + Math.ceil(l.text.length / perLine), 0);
      bodyLines = Math.max(bodyLines, n);
    }
    h += lineMm * (1 + bodyLines) + 2.4 + 3; // header + body, padding, gap
  }
  return h;
}

// ---------- helpers ----------

/** "שבצק_021226.pdf" */
export function pdfFileName(day: string): string {
  return `שבצק_${day.slice(8, 10)}${day.slice(5, 7)}${day.slice(2, 4)}.pdf`;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return Math.abs(a);
}

function mod(a: number, m: number): number {
  return ((a % m) + m) % m;
}
