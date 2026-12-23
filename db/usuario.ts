import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import pg from 'pg';

/** Cria ou atualiza um usuário do painel. Só o dono do banco consegue: a aplicação não escreve em usuarios nem contas. */
export async function salvarUsuario(dono: pg.Client, u: { email: string; senha: string; papel: string }) {
  await dono.query('begin');
  try {
    const { rows } = await dono.query<{ id: string }>(
      `insert into usuarios (id, name, email, "emailVerified", papel) values ($1, $2, $3, true, $4)
       on conflict (email) do update set papel = excluded.papel, "updatedAt" = now() returning id`,
      [randomUUID(), u.papel, u.email.toLowerCase(), u.papel],
    );
    const id = rows[0].id;
    // Senha ou papel novo derruba as sessões abertas.
    await dono.query('delete from sessoes where "userId" = $1', [id]);
    await dono.query('delete from contas where "userId" = $1', [id]);
    await dono.query(
      `insert into contas (id, "accountId", "providerId", "userId", password, "updatedAt") values ($1, $2, 'credential', $2, $3, now())`,
      [randomUUID(), id, await hashPassword(u.senha)],
    );
    await dono.query('commit');
  } catch (erro) {
    await dono.query('rollback');
    throw erro;
  }
}

if (import.meta.main) {
  // A senha vem do ambiente para não ficar no histórico do terminal.
  const [email, papel] = process.argv.slice(2);
  const { BANCO_DONO_URL, SENHA: senha } = process.env;
  if (!BANCO_DONO_URL || !email || !papel || !senha || senha.length < 12)
    throw new Error('Uso: npm run usuario -- email atendente|demo, com BANCO_DONO_URL e SENHA (12 ou mais caracteres) no ambiente');
  const dono = new pg.Client(BANCO_DONO_URL);
  await dono.connect();
  await salvarUsuario(dono, { email, senha, papel }).finally(() => dono.end());
  console.log(`${email}: ${papel}`);
}
