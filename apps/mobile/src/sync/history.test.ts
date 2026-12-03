import { describe, expect, it } from 'vitest';
import { normalizeHistory } from './history';

describe('normalizeHistory', () => {
  it('merges repeated roles, drops empties, a leading reply and trailing replies', () => {
    expect(
      normalizeHistory([
        { role: 'assistant', text: 'שלום' },
        { role: 'user', text: 'א' },
        { role: 'user', text: ' ב ' },
        { role: 'assistant', text: '' },
        { role: 'assistant', text: 'ג' },
        { role: 'user', text: 'ד' },
        { role: 'assistant', text: 'ה' },
      ]),
    ).toEqual([
      { role: 'user', text: 'א\nב' },
      { role: 'assistant', text: 'ג' },
      { role: 'user', text: 'ד' },
    ]);
  });

  it('keeps the last turns, starting with the user, and caps long texts', () => {
    const long = Array.from({ length: 30 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: `${i}` }));
    const out = normalizeHistory([...long, { role: 'user', text: 'x'.repeat(3000) }]);
    expect(out.length).toBeLessThanOrEqual(19);
    expect(out[0].role).toBe('user');
    expect(out.at(-1)!.text).toHaveLength(2000);
    out.forEach((m, i) => expect(m.role).toBe(i % 2 ? 'assistant' : 'user'));
  });
});
