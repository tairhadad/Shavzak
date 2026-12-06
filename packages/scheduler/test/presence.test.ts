import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { importPresence, MEDIC_TAG, REPORT_PREFIX } from '../src/import/presence';
import { withDefaults } from '../src/settings';
import { at } from '../src/time';
import type { Platoon } from '../src/types';
import { PRESENCE_PATH, readWorkbookRows, soldier } from './helpers';

const settings = withDefaults();
const P: Platoon[] = [
  { id: 'מ-1', name: 'מ-1', countInAvailability: true },
  { id: 'מ-5', name: 'מ-5', countInAvailability: true },
];

describe('presence report — synthetic', () => {
  const header = ['מחלקה', 'מספר אישי', 'שם פרטי', 'שם משפחה', 'טלפון', 'דמ"ח', '12/1/26', '12/2/26', '12/3/26', '12/4/26', '12/5/26'];
  const rows = [
    ['', '', '', '', '', '', "יום ג'", "יום ד'", "יום ה'", "יום ו'", 'שבת'],
    header,
    ['מחלקה 1', '1234567', 'דניאל', 'כץ', '050-1111111', 'לוחם', '1', 'יוצא', 'א', 'חוזר', '1'],
    ['מחלקה 5', '7654321', 'רון', 'לוי', '050-2222222', 'חובש', 'ש', 'ש', '1', '1', '0'],
    ['נהגים', '1111111', 'דימה', 'נהג', '050-3333333', 'לוחם', '1', '1', '1', '1', '1'],
  ];
  const existing = { soldiers: [soldier({ id: 'k', firstName: 'דניאל', lastName: 'כץ', platoonId: 'מ-1' }), soldier({ id: 'gone', firstName: 'אבי', lastName: 'אבי', platoonId: 'מ-1' })], platoons: P, settings };
  const r = importPresence(rows, existing);

  it('reads the date range and matches or adds soldiers', () => {
    expect([r.from, r.to]).toEqual(['2026-12-01', '2026-12-05']);
    expect(r.rows.map((x) => [x.name, x.status])).toEqual([['דניאל כץ', 'matched'], ['רון לוי', 'new'], ['דימה נהג', 'new']]);
    expect(r.newSoldiers.find((s) => s.firstName === 'רון')).toMatchObject({ platoonId: 'מ-5', qualifications: [MEDIC_TAG] });
    expect(r.newSoldiers.find((s) => s.firstName === 'דימה')).toMatchObject({ isDriver: true, platoonId: 'נהגים' });
    expect(r.newPlatoons.map((p) => p.name)).toEqual(['נהגים']);
    expect(r.notInReport.map((s) => s.id)).toEqual(['gone']);
  });

  it('turns codes into not-on-base intervals: leave 11:00 → return 11:00, other codes all day', () => {
    const of = (id: string) => r.availability.filter((a) => a.soldierId === id).map((a) => [a.from, a.to, a.kind]);
    expect(of('k')).toEqual([[at('2026-12-02', '11:00'), at('2026-12-04', '11:00'), 'home']]);
    const ron = r.newSoldiers.find((s) => s.firstName === 'רון')!.id;
    expect(of(ron)).toEqual([
      [at('2026-12-01', '00:00'), at('2026-12-03', '00:00'), 'other'],
      [at('2026-12-05', '00:00'), at('2026-12-06', '00:00'), 'other'],
    ]);
    expect(r.availability.every((a) => a.id.startsWith(REPORT_PREFIX))).toBe(true);
    expect(r.availability.find((a) => a.soldierId === ron)!.note).toContain('ש');
  });

  it('never keeps personal numbers or phones', () => {
    const json = JSON.stringify(r);
    for (const secret of ['1234567', '050-1111111', '7654321']) expect(json).not.toContain(secret);
  });

  it('reads day/month dates too', () => {
    const dm = rows.map((x, i) => (i === 1 ? [...header.slice(0, 6), '30/11/2026', '1/12/2026', '2/12/2026', '3/12/2026', '4/12/2026'] : x));
    expect([importPresence(dm, existing).from, importPresence(dm, existing).to]).toEqual(['2026-11-30', '2026-12-04']);
  });
});

describe.skipIf(!existsSync(PRESENCE_PATH))('presence report — the real file', () => {
  it('reads every soldier and the whole month', () => {
    const sheet = Object.values(readWorkbookRows(PRESENCE_PATH))[0];
    const r = importPresence(sheet, { soldiers: [], platoons: P, settings });
    expect([r.from, r.to]).toEqual(['2026-11-29', '2026-12-31']);
    expect(r.rows).toHaveLength(57);
    expect(r.newSoldiers.filter((s) => s.qualifications.includes(MEDIC_TAG))).toHaveLength(6);
    expect(r.newSoldiers.filter((s) => s.isDriver)).toHaveLength(1);
    const shir = r.newSoldiers.find((s) => s.firstName === 'שיר' && s.lastName === 'איטח')!;
    expect(r.availability.filter((a) => a.soldierId === shir.id && a.kind === 'home')[0]).toMatchObject({ from: at('2026-12-03', '11:00'), to: at('2026-12-06', '11:00') });
    expect(JSON.stringify(r)).not.toMatch(/05\d-\d{7}/);
  });
});
