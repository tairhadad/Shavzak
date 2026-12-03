import { buildAssistantContext } from '@shavzak/scheduler';
import { describe, expect, it } from 'vitest';
import { checkRequest } from '../functions/_shared/request';

const context = buildAssistantContext(
  {
    platoons: [{ id: 'p1', name: 'מ-1', countInAvailability: true }],
    soldiers: [{ id: 's1', firstName: 'יוסף', lastName: 'שמעיה', platoonId: 'p1', commanderLevel: 0, isDriver: false, qualifications: [], active: true }],
    tasks: [{ id: 't1', name: 'ש.ג.', shiftDurationMin: 240, firstShiftStart: '06:00', requiredSoldiers: 1, requiredCommanders: 0, requiredDrivers: 0, showInPrint: true, difficultyWeight: 1, order: 0 }],
  },
  0,
);
const UNIT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const ok = { unitId: UNIT, messages: [{ role: 'user', text: 'יוסף לא בש.ג. בלילה' }], context };

describe('ai-assistant request check', () => {
  it('accepts what the app sends', () => {
    expect(checkRequest(ok)).toMatchObject({ ok: true, body: { unitId: UNIT } });
    const convo = [
      { role: 'user', text: 'א' },
      { role: 'assistant', text: 'ב' },
      { role: 'user', text: 'ג' },
    ];
    expect(checkRequest({ ...ok, messages: convo }).ok).toBe(true);
  });

  it('rejects bad units, long or broken conversations and junk context', () => {
    expect(checkRequest({ ...ok, unitId: 'x' }).ok).toBe(false);
    expect(checkRequest({ ...ok, messages: [] }).ok).toBe(false);
    expect(checkRequest({ ...ok, messages: [{ role: 'user', text: 'x'.repeat(2001) }] }).ok).toBe(false);
    expect(checkRequest({ ...ok, messages: [{ role: 'system', text: 'x' }] }).ok).toBe(false);
    expect(checkRequest({ ...ok, messages: [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }] }).ok).toBe(false);
    expect(checkRequest({ ...ok, messages: [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }] }).ok).toBe(false);
    expect(checkRequest({ ...ok, messages: Array.from({ length: 21 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'x' })) }).ok).toBe(false);
    expect(checkRequest({ ...ok, context: { ...context, soldiers: [{ id: 1 }] } }).ok).toBe(false);
    expect(checkRequest({ ...ok, context: { ...context, extra: 'x'.repeat(100_001) } }).ok).toBe(false);
    expect(checkRequest(null).ok).toBe(false);
  });
});
