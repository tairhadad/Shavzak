import { at, generateShifts, publicationPeriod, solve, withDefaults, type Assignment, type Platoon, type Shift, type Soldier, type Task } from '@shavzak/scheduler';
import { describe, expect, it } from 'vitest';
import { HAS_REAL_DATA, realData } from '../../../../packages/scheduler/test/helpers';
import { buildLayout, fontSizeFor, gridUnit, NOTE_BG, pdfFileName, renderShavzakHtml, type PrintData } from './render';

const DAY = '2026-12-02'; // Wednesday, like the sample
const P: Platoon[] = [
  { id: 'p1', name: 'מ-1', countInAvailability: true },
  { id: 'p5', name: 'מ-5', countInAvailability: true },
];
const soldier = (id: string, first: string, last: string, platoonId = 'p1'): Soldier => ({
  id,
  firstName: first,
  lastName: last,
  platoonId,
  commanderLevel: 0,
  isDriver: false,
  qualifications: [],
  active: true,
});
const task = (id: string, name: string, order: number, partial: Partial<Task> = {}): Task => ({
  id,
  name,
  shiftDurationMin: 240,
  firstShiftStart: '06:00',
  requiredSoldiers: 1,
  requiredCommanders: 0,
  requiredDrivers: 0,
  showInPrint: true,
  difficultyWeight: 1,
  order,
  ...partial,
});
const assign = (shift: Shift, soldierId: string, partial: Partial<Assignment> = {}): Assignment => ({
  id: `${shift.id}#${soldierId}`,
  shiftId: shift.id,
  soldierId,
  role: 'soldier',
  locked: false,
  ...partial,
});

function fixture(): PrintData {
  const settings = withDefaults();
  const tasks = [
    task('patrol', 'כרמל רכוב', 0, { shiftDurationMin: 480, requiredSoldiers: 2 }),
    task('gate', 'תאנה', 1),
    task('duty', 'ק מוצב', 2, { shiftDurationMin: 1440 }),
    task('hidden', 'לא מודפס', 3, { showInPrint: false }),
  ];
  const from = at(DAY, settings.dayStart);
  const shifts = generateShifts(tasks, from, from + 1440, settings);
  const sh = (taskId: string, i: number) => shifts.filter((s) => s.taskId === taskId).sort((a, b) => a.start - b.start)[i];
  const soldiers = [soldier('a', 'יקיר', 'בלום'), soldier('b', 'גיא', 'נשר'), soldier('c', 'נדב', 'עמיר', 'p5'), soldier('d', 'איתי', 'סופר', 'p5')];
  const assignments = [
    assign(sh('patrol', 0), 'a'),
    assign(sh('patrol', 0), 'b'),
    assign(sh('patrol', 1), 'a'),
    assign(sh('patrol', 1), 'c'),
    assign(sh('gate', 0), 'c'),
    assign(sh('gate', 1), 'd'),
    assign(sh('duty', 0), 'd', { note: 'איתי סופר עד 18:00 ואז אוריאל שורקי' }),
    assign(sh('hidden', 0), 'a'),
  ];
  return { platoons: P, soldiers, tasks, settings, shifts, assignments };
}

describe('renderShavzakHtml', () => {
  it('matches the snapshot', () => {
    const html = renderShavzakHtml(fixture(), { days: [DAY], printedAt: at(DAY, '10:00') });
    expect(html).toMatchSnapshot();
  });

  it("prints the day's notes under its tables, and only that day's", () => {
    const notes = [
      { day: DAY, text: 'ישראל ישראלי: 12 שעות' },
      { day: '2026-12-03', text: 'של מחר' },
    ];
    // only the table unless asked
    expect(renderShavzakHtml({ ...fixture(), notes }, { days: [DAY] })).not.toContain('class="notes"');
    const html = renderShavzakHtml({ ...fixture(), notes }, { days: [DAY], withNotes: true });
    expect(html).toContain('<div class="notes"><b>הערות</b><div>ישראל ישראלי: 12 שעות</div></div>');
    expect(html).not.toContain('של מחר');
    expect(renderShavzakHtml(fixture(), { days: [DAY] })).not.toContain('class="notes"');
  });

  it('is RTL, titled by day, and lists print tasks in order', () => {
    const html = renderShavzakHtml(fixture(), { days: [DAY] });
    expect(html).toContain('<html dir="rtl" lang="he">');
    expect(html).toContain('<div class="title">רביעי 02/12/2026</div>');
    const order = ['כרמל רכוב', 'תאנה', 'ק מוצב'].map((n) => html.indexOf(`>${n}<`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain('לא מודפס');
  });

  it('spans 4-hour columns: 8h = 2, 24h = 6', () => {
    const { units, blocks } = buildLayout(fixture(), DAY, { days: [DAY] });
    expect(units).toBe(6);
    const spans = (name: string) => blocks.find((b) => b.task.name === name)!.cells.map((c) => c.span);
    expect(spans('כרמל רכוב')).toEqual([2, 2, 2]);
    expect(spans('תאנה')).toEqual([1, 1, 1, 1, 1, 1]);
    expect(spans('ק מוצב')).toEqual([6]);
  });

  it('marks ended shifts "--" and running ones "מ HH:mm"', () => {
    const { blocks } = buildLayout(fixture(), DAY, { days: [DAY], printedAt: at(DAY, '10:00') });
    const cells = (name: string) => blocks.find((b) => b.task.name === name)!.cells.flatMap((c) => (c.kind === 'shift' ? [c] : []));
    const gate = cells('תאנה');
    expect(gate[0].lines).toEqual([{ text: '--' }]); // 06:00-10:00 is over
    expect(gate[1].header).toBe('10:00-14:00');
    expect(cells('כרמל רכוב')[0].header).toBe('מ 10:00');
    expect(cells('ק מוצב')[0].header).toBe('מ 10:00');
    expect(gate[2].lines).toEqual([{ text: '--' }]); // nobody assigned
  });

  it('colours by platoon: whole cell when uniform, per name when mixed', () => {
    const { blocks } = buildLayout(fixture(), DAY, { days: [DAY] });
    const [uniform, mixed] = blocks[0].cells.flatMap((c) => (c.kind === 'shift' ? [c] : []));
    expect(uniform.bg).toBe('#cfe2f3');
    expect(uniform.lines.map((l) => l.text)).toEqual(['יקיר בלום מ-1', 'גיא נשר מ-1']);
    expect(mixed.bg).toBeUndefined();
    expect(mixed.lines).toEqual([
      { text: 'יקיר בלום מ-1', bg: '#cfe2f3' },
      { text: 'נדב עמיר מ-5', bg: '#d9ead3' },
    ]);
  });

  it('shows a note instead of the name, on light red', () => {
    const html = renderShavzakHtml(fixture(), { days: [DAY] });
    expect(html).toContain(`<td class="body" colspan="6" style="background:${NOTE_BG}"><span class="line note">איתי סופר עד 18:00 ואז אוריאל שורקי</span></td>`);
  });

  it('gives header and body cells the same column spans', () => {
    const html = renderShavzakHtml(fixture(), { days: [DAY] });
    const block = html.split('<table class="block">')[1];
    const [head, body] = block.split('</tr><tr>');
    const spans = (row: string) => [...row.matchAll(/colspan="(\d+)"/g)].map((m) => Number(m[1]));
    expect(spans(head)).toEqual([2, 2, 2]);
    expect(spans(body)).toEqual(spans(head));
  });

  it('filters by platoon and drops blocks without its soldiers', () => {
    const { blocks } = buildLayout(fixture(), DAY, { days: [DAY], platoonId: 'p1' });
    expect(blocks.map((b) => b.task.name)).toEqual(['כרמל רכוב']);
    const texts = blocks[0].cells.flatMap((c) => (c.kind === 'shift' ? c.lines.map((l) => l.text) : []));
    expect(texts).not.toContain('נדב עמיר מ-5');
  });

  it('one page per day, page break between them', () => {
    const html = renderShavzakHtml(fixture(), { days: [DAY, '2026-12-03'] });
    expect(html.match(/<section class="page"/g)).toHaveLength(2);
    expect(html).toContain('אין שיבוצים ליום זה');
  });

  it('escapes HTML in names and notes', () => {
    const d = fixture();
    d.soldiers[0] = { ...d.soldiers[0], firstName: '<b>' };
    expect(renderShavzakHtml(d, { days: [DAY] })).toContain('&lt;b&gt; בלום');
  });
});

describe('layout helpers', () => {
  it('uses a finer grid when shifts are not on 4-hour boundaries', () => {
    const from = at(DAY, '06:00');
    const s = (start: number, end: number): Shift => ({ id: `${start}`, taskId: 't', start: from + start, end: from + end, day: DAY });
    expect(gridUnit(from, [s(0, 240), s(240, 720)])).toBe(240);
    expect(gridUnit(from, [s(0, 180), s(180, 360)])).toBe(60);
    expect(gridUnit(from, [s(-60, 120)])).toBe(60);
  });

  it('shrinks the font down to 9pt, never below', () => {
    const small = buildLayout(fixture(), DAY, { days: [DAY] });
    expect(fontSizeFor(small)).toBe(11);
    const tall = { ...small, blocks: Array.from({ length: 30 }, () => small.blocks[0]) };
    expect(fontSizeFor(tall)).toBe(9);
  });

  it('names the file שבצק_DDMMYY.pdf', () => {
    expect(pdfFileName('2026-12-02')).toBe('שבצק_021226.pdf');
  });
});

describe.skipIf(!HAS_REAL_DATA)('real data', () => {
  it('renders a solved day from the workbook with full rows', () => {
    const imp = realData();
    const settings = withDefaults(imp.settings);
    const period = publicationPeriod(DAY, settings);
    const shifts = generateShifts(imp.tasks, period.from, period.to, settings);
    const result = solve({ ...imp, settings, period, shifts, assignments: [] }, { seed: 1, timeLimitMs: 2000 });
    const data: PrintData = { platoons: imp.platoons, soldiers: imp.soldiers, tasks: imp.tasks, settings, shifts, assignments: result.assignments };

    const { units, blocks } = buildLayout(data, DAY, { days: [DAY] });
    expect(units).toBe(6);
    expect(blocks.map((b) => b.task.name)).toEqual(
      imp.tasks.filter((t) => t.showInPrint && shifts.some((s) => s.taskId === t.id)).sort((a, b) => a.order - b.order).map((t) => t.name),
    );
    for (const b of blocks) expect(b.cells.reduce((n, c) => n + c.span, 0)).toBe(6);
    const html = renderShavzakHtml(data, { days: [DAY] });
    expect(html).toContain('רביעי 02/12/2026');
    expect(fontSizeFor({ units, blocks })).toBeGreaterThanOrEqual(9);
  });
});

describe('a shift running past the day start', () => {
  it('prints 14:00-06:00 on its day and 06:00-14:00 on the next, with the same crew', () => {
    const settings = withDefaults();
    const rk = task('rk', 'כרמל רכוב', 0, { shiftDurationMin: 1440, firstShiftStart: '14:00' });
    const from = at(DAY, settings.dayStart);
    const shifts = generateShifts([rk], from, from + 1440, settings);
    const data: PrintData = { platoons: P, soldiers: [soldier('a', 'יקיר', 'בלום')], tasks: [rk], settings, shifts, assignments: [assign(shifts[0], 'a')] };
    const today = buildLayout(data, DAY, { days: [DAY] });
    const next = buildLayout(data, '2026-12-03', { days: ['2026-12-03'] });
    const shiftCells = (l: ReturnType<typeof buildLayout>) => l.blocks[0].cells.filter((c) => c.kind === 'shift') as Array<{ header: string; lines: { text: string }[] }>;
    expect(shiftCells(today).map((c) => c.header)).toEqual(['14:00-06:00']);
    expect(shiftCells(next).map((c) => c.header)).toEqual(['06:00-14:00']);
    expect(shiftCells(next)[0].lines.map((x) => x.text)).toEqual(['יקיר בלום מ-1']);
  });
});
