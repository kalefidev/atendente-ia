import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';

export type Banco = pg.Pool;
export type Conexao = pg.PoolClient;

/** Pool do Postgres. Na Vercel, `attachDatabasePool` fecha as conexões paradas antes de a função ser suspensa. */
export function criarBanco(url: string | undefined): Banco {
  if (!url) throw new Error('Defina a URL do banco no .env (DATABASE_URL para o agente, PAINEL_DATABASE_URL para o painel)');
  const banco = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 15_000 });
  // Sem isto, uma conexão parada que o servidor fecha derruba o processo.
  banco.on('error', (erro) => console.error('[banco]', erro.message));
  attachDatabasePool(banco);
  return banco;
}

let doAgente: Banco | undefined;
/** Banco do agente (papel atendente_agente): um pool por processo. */
export const bancoDoAgente = (env = process.env) => (doAgente ??= criarBanco(env.DATABASE_URL));
