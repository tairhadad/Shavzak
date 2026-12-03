import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { TARGET, expectedCopy } from '../../scripts/sync-shared.mjs';

describe('Edge Function shared prompt', () => {
  it('matches packages/scheduler/src/assistant/prompt.ts (run `npm run sync:shared` if this fails)', () => {
    expect(readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n')).toBe(expectedCopy());
  });
});
