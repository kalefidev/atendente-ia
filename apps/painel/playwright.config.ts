import { defineConfig } from '@playwright/test';

// Mesmo .env da raiz: Supabase (usuário de teste), API do agente (modelo de verdade, RAG e API da loja).
try {
  process.loadEnvFile('../../.env');
} catch {
  // variáveis já no ambiente
}

export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  retries: 0,
  globalSetup: './e2e/preparar.ts',
  use: { baseURL: 'http://localhost:3001', storageState: 'e2e/.auth/sessao.json', trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm run api', cwd: '../..', url: 'http://localhost:3000/saude', reuseExistingServer: true, timeout: 120_000 },
    { command: 'npm run build && npm run start', url: 'http://localhost:3001/login', reuseExistingServer: true, timeout: 300_000 },
  ],
});
