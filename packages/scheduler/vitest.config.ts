import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The real workbook has soldiers' names, so it stays on the developer's computer and is not in git.
// Without it (a fresh clone), the tests that read it are skipped.
const hasRealData = existsSync(fileURLToPath(new URL('../../docs/reference/שבצ״ק פלוגה ד׳ סוסיא.xlsx', import.meta.url)));

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: hasRealData ? [] : ['test/real-data.test.ts', 'test/assistant.test.ts'],
    testTimeout: 60_000,
  },
});
