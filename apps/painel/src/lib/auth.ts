import { criarBanco } from '@atendente/agente/banco';
import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';

export const banco = criarBanco(process.env.PAINEL_DATABASE_URL);

/**
 * Login do painel. Só a rota de entrar é publicada (app/api/auth/sign-in/email): com um usuário visitante compartilhado,
 * rotas como "listar sessões" ou "encerrar as outras" deixariam um visitante mexer na sessão de outro.
 * Segredo e endereço: BETTER_AUTH_SECRET e BETTER_AUTH_URL.
 */
export const auth = betterAuth({
  database: banco,
  emailAndPassword: { enabled: true, disableSignUp: true },
  user: { modelName: 'usuarios', additionalFields: { papel: { type: 'string', required: true, input: false } } },
  session: { modelName: 'sessoes', expiresIn: 60 * 60 * 24 * 7, disableSessionRefresh: true },
  account: { modelName: 'contas' },
  verification: { modelName: 'verificacoes' },
  // No banco, para valer em todas as instâncias da função.
  rateLimit: { enabled: true, storage: 'database', modelName: 'limites_login', customRules: { '/sign-in/email': { window: 60, max: 5 } } },
  plugins: [nextCookies()],
});
