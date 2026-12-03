import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { TARGET, expectedCopy } from '../../scripts/sync-shared.mjs';

describe('Edge Function shared prompt', () => {
  it('matches packages/scheduler/src/assistant/prompt.ts (run `npm run sync:shared` if this fails)', () => {
    expect(readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n')).toBe(expectedCopy());
  });
});

describe('dashboard bundle', () => {
  it('inlines the shared files into one importable file', async () => {
    // @ts-expect-error plain .mjs script without types
    const { bundle } = await import('../../scripts/bundle-function.mjs');
    const out: string = bundle();
    expect(out).not.toContain('../_shared/');
    expect(out.match(/^import .*$/gm)).toEqual([
      "import Anthropic from 'npm:@anthropic-ai/sdk@1.16.0';",
      "import { createClient } from 'npm:@supabase/supabase-js@2.120.0';",
    ]);
    for (const name of ['export const ASSISTANT_TOOLS', 'export function systemPrompt', 'export function checkRequest', 'Deno.serve(']) expect(out).toContain(name);
  });
});
