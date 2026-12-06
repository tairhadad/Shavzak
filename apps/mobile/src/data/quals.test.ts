import { describe, expect, it } from 'vitest';
import { formatQuals, parseQuals } from './quals';

describe('task qualifications field', () => {
  it('reads tags, counts and optional hours', () => {
    expect(parseQuals('חובש:1 22:00-06:00, קשר')).toEqual([
      { tag: 'חובש', count: 1, window: { from: '22:00', to: '06:00' } },
      { tag: 'קשר', count: 1 },
    ]);
    expect(parseQuals('חובש 6:00 - 14:00')).toEqual([{ tag: 'חובש', count: 1, window: { from: '06:00', to: '14:00' } }]);
    expect(parseQuals('')).toEqual([]);
  });
  it('rejects bad counts and hours', () => {
    expect(parseQuals('חובש:0')).toBeNull();
    expect(parseQuals('חובש:1 25:00-06:00')).toBeNull();
  });
  it('round-trips', () => {
    const s = 'חובש:1 22:00-06:00, קשר:2';
    expect(formatQuals(parseQuals(s)!)).toBe(s);
  });
});
