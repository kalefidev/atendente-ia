import type { NextConfig } from 'next';

// O .env fica na raiz do monorepo (o mesmo da API do agente). Na Vercel as variáveis vêm do projeto.
try {
  process.loadEnvFile('../../.env');
} catch {
  // sem .env (CI, Vercel)
}

// O agente e o MCP (pacotes do monorepo, em TypeScript) rodam como funções em /api.
const config: NextConfig = { transpilePackages: ['@atendente/agente', '@atendente/mcp-loja'] };
export default config;
