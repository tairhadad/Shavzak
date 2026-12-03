// Copies the dependency-free assistant prompt + tools into the Edge Function's _shared folder.
// Run after editing packages/scheduler/src/assistant/prompt.ts: npm run sync:shared
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const SOURCE = `${root}packages/scheduler/src/assistant/prompt.ts`;
export const TARGET = `${root}supabase/functions/_shared/prompt.ts`;
export const BANNER = '// GENERATED from packages/scheduler/src/assistant/prompt.ts by `npm run sync:shared`. Do not edit.\n';

export function expectedCopy() {
  return BANNER + readFileSync(SOURCE, 'utf8').replace(/\r\n/g, '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(TARGET, expectedCopy());
  console.log('updated', TARGET);
}
