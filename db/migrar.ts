import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const PASTA = new URL('migrations/', import.meta.url);

/** Aplica, em ordem e uma vez só, os .sql de db/migrations. Cada arquivo roda numa transação. */
export async function migrar(dono: pg.Client): Promise<string[]> {
  await dono.query('create table if not exists migracoes (arquivo text primary key, aplicada_em timestamptz not null default now())');
  await dono.query('alter table migracoes enable row level security');
  const { rows } = await dono.query('select arquivo from migracoes');
  const feitas = new Set(rows.map((r) => r.arquivo));
  const novas = (await readdir(PASTA)).filter((a) => a.endsWith('.sql') && !feitas.has(a)).sort();
  for (const arquivo of novas) {
    await dono.query('begin');
    try {
      await dono.query(await readFile(new URL(arquivo, PASTA), 'utf8'));
      await dono.query('insert into migracoes (arquivo) values ($1)', [arquivo]);
      await dono.query('commit');
    } catch (erro) {
      await dono.query('rollback');
      throw erro;
    }
  }
  return novas;
}

/** A senha de cada papel de login é a que está na URL dele: rodar de novo depois de trocar a URL troca a senha. */
export async function definirSenha(dono: pg.Client, url: string) {
  const { username, password } = new URL(url);
  await dono.query(`alter role ${pg.escapeIdentifier(username)} password ${pg.escapeLiteral(decodeURIComponent(password))}`);
}

if (import.meta.main) {
  const { BANCO_DONO_URL, DATABASE_URL, PAINEL_DATABASE_URL } = process.env;
  if (!BANCO_DONO_URL) throw new Error('Defina BANCO_DONO_URL (dono do banco) no .env');
  const dono = new pg.Client(BANCO_DONO_URL);
  await dono.connect();
  try {
    console.log('Migrações aplicadas:', (await migrar(dono)).join(', ') || 'nenhuma nova');
    for (const url of [DATABASE_URL, PAINEL_DATABASE_URL]) if (url) await definirSenha(dono, url);
  } finally {
    await dono.end();
  }
}
