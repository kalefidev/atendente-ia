import type { Banco, Conexao } from '@atendente/agente/banco';

export type Papel = 'atendente' | 'demo';

/** Papel do usuário → papel do Postgres e schema. "demo" cai nas visões sem dado de contato (db/migrations). */
const NO_BANCO: Record<Papel, [string, string]> = { atendente: ['painel_atendente', 'public'], demo: ['painel_demo', 'demo'] };

/**
 * Roda as consultas numa transação com o papel do usuário logado. Quem decide o que ele lê e muda é o Postgres
 * (permissões e RLS): o login do painel (atendente_painel), sem assumir um papel, não lê nenhuma conversa.
 */
export async function comPapel<T>(banco: Banco, papel: Papel, consulta: (db: Conexao) => Promise<T>): Promise<T> {
  const db = await banco.connect();
  try {
    await db.query('begin');
    await db.query("select set_config('role', $1, true), set_config('search_path', $2, true)", NO_BANCO[papel]);
    const resultado = await consulta(db);
    await db.query('commit');
    db.release();
    return resultado;
  } catch (erro) {
    db.release(true); // fecha a conexão: o servidor desfaz a transação e o papel não sobra para outra requisição
    throw erro;
  }
}
