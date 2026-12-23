'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { exigirAtendente } from '@/lib/acesso';
import { auth } from '@/lib/auth';
import { decifrarContato } from '@/lib/contato';
import { SQL_MENSAGENS, type Estado, type Mensagem } from '@/lib/tipos';

/** Visitante: entra com o usuário demo (papel "demo", só leitura). As credenciais ficam só no ambiente. */
export async function entrarComoVisitante() {
  const { DEMO_EMAIL: email, DEMO_SENHA: password } = process.env;
  if (!email || !password) return 'Login de visitante não configurado.';
  try {
    await auth.api.signInEmail({ body: { email, password }, headers: await headers() });
  } catch (erro) {
    console.error('[visitante]', (erro as Error).message);
    return 'Não deu para entrar como visitante agora.';
  }
  redirect('/conversas');
}

export async function sair() {
  await auth.api.signOut({ headers: await headers() });
  redirect('/login');
}

export async function mudarEstado(conversaId: string, estado: Estado) {
  const comoAtendente = await exigirAtendente();
  await comoAtendente((db) => db.query('update conversas set estado = $2 where id = $1', [conversaId, estado]));
  revalidatePath(`/conversas/${conversaId}`);
}

/** Grava a fala do atendente e, se a conversa veio do WhatsApp, manda pelo workflow 4 do n8n. */
export async function enviarComoHumano(conversaId: string, texto: string) {
  const comoAtendente = await exigirAtendente();
  texto = texto.trim();
  if (!texto) return;
  const { N8N_ENVIO_URL: envio, WEBHOOK_TOKEN: token, CONTATO_SEGREDO: segredo } = process.env;

  const conversa = await comoAtendente(async (db) => {
    const { rows } = await db.query<{ canal: string; estado: Estado; contato_cifrado: string | null }>(
      'select canal, estado, contato_cifrado from conversas where id = $1',
      [conversaId],
    );
    if (rows[0]?.estado !== 'humano') throw new Error('Assuma a conversa antes de responder.');
    if (rows[0].canal === 'whatsapp' && (!envio || !token || !segredo || !rows[0].contato_cifrado))
      throw new Error('Envio para o WhatsApp não configurado (N8N_ENVIO_URL, WEBHOOK_TOKEN, CONTATO_SEGREDO).');
    await db.query("insert into mensagens (conversa_id, autor, texto) values ($1, 'humano', $2)", [conversaId, texto]);
    await db.query('update conversas set atualizada_em = now() where id = $1', [conversaId]);
    return rows[0];
  });
  revalidatePath(`/conversas/${conversaId}`);

  if (conversa.canal === 'whatsapp') {
    const r = await fetch(envio!, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ numero: decifrarContato(conversa.contato_cifrado!, segredo!), texto }),
    });
    if (!r.ok) throw new Error(`Mensagem gravada, mas o envio pelo WhatsApp falhou (n8n respondeu ${r.status}).`);
  }
}

/** Simulador: o mesmo webhook do WhatsApp (POST /mensagens da API do agente), com canal "simulador". */
export async function falarNoSimulador(contato: string, texto: string) {
  await exigirAtendente();
  const r = await fetch(`${process.env.AGENTE_API_URL}/mensagens`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.WEBHOOK_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ id: crypto.randomUUID(), canal: 'simulador', contato, texto }),
  });
  if (!r.ok) throw new Error(`A API do agente respondeu ${r.status}.`);
  return ((await r.json()) as { conversaId: string }).conversaId;
}

export async function lerMensagens(conversaId: string): Promise<Mensagem[]> {
  const comoAtendente = await exigirAtendente();
  return (await comoAtendente((db) => db.query<Mensagem>(SQL_MENSAGENS, [conversaId]))).rows;
}
