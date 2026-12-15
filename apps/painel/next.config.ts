import type { NextConfig } from 'next';

// O .env fica na raiz do monorepo (o mesmo da API do agente). Na Vercel as variáveis vêm do projeto.
try {
  process.loadEnvFile('../../.env');
} catch {
  // sem .env (CI, Vercel)
}

const config: NextConfig = {};
export default config;
