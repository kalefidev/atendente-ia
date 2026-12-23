import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // "@/..." é o alias do painel (apps/painel/tsconfig.json).
  resolve: { alias: [{ find: /^@\//, replacement: fileURLToPath(new URL('apps/painel/src/', import.meta.url)) }] },
  test: {
    include: ['{packages,apps}/*/tests/**/*.test.{ts,tsx}', '{db,evals}/tests/**/*.test.ts'],
    globalSetup: ['db/tests/preparar.ts'],
    passWithNoTests: true,
  },
});
