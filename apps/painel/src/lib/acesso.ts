import type { Conexao } from '@atendente/agente/banco';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { auth, banco } from './auth';
import { comPapel, type Papel } from './papeis';

/** Papel de quem está logado, conferido no banco (uma vez por página): "atendente" ou "demo" (visitante, só leitura). */
export const papel = cache(async (): Promise<Papel | undefined> => {
  const sessao = await auth.api.getSession({ headers: await headers() });
  const p = sessao?.user.papel;
  return p === 'atendente' || p === 'demo' ? p : undefined;
});

/** Consulta de página: sem sessão, volta para o login; com sessão, lê com o papel do usuário. */
export async function consultar<T>(consulta: (db: Conexao) => Promise<T>): Promise<T> {
  const p = await papel();
  if (!p) redirect('/login');
  return comPapel(banco, p, consulta);
}

/** Toda ação que muda algo ou chama o modelo passa por aqui. O banco recusa o mesmo para o papel "demo". */
export async function exigirAtendente() {
  if ((await papel()) !== 'atendente') throw new Error('Acesso só para atendentes.');
  return <T>(consulta: (db: Conexao) => Promise<T>) => comPapel(banco, 'atendente', consulta);
}
