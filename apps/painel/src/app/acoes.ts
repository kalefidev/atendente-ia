'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { exigirAtendente } from '@/lib/acesso';
import { decifrarContato } from '@/lib/contato';
import { criarSupabase } from '@/lib/supabase';
import { COLUNAS_MENSAGEM, paraMensagem, type Estado, type Mensagem } from '@/lib/tipos';

export async function entrar(_anterior: string | null, form: FormData) {
  const supabase = await criarSupabase();
  const { error } = await supabase.auth.signInWithPassword({ email: String(form.get('email')), password: String(form.get('senha')) });
  if (error) return 'E-mail ou senha inválidos.';
  redirect('/conversas');
}

/** Visitante: entra com o usuário demo (papel "demo", só leitura). As credenciais ficam só no ambiente. */
export async function entrarComoVisitante() {
  const { DEMO_EMAIL: email, DEMO_SENHA: password } = process.env;
  if (!email || !password) return 'Login de visitante não configurado.';
  const { error } = await (await criarSupabase()).auth.signInWithPassword({ email, password });
  if (error) return 'Não deu para entrar como visitante agora.';
  redirect('/conversas');
}

export async function sair() {
  await (await criarSupabase()).auth.signOut();
  redirect('/login');
}

export async function mudarEstado(conversaId: string, estado: Estado) {
  const supabase = await exigirAtendente();
  const { error } = await supabase.from('conversas').update({ estado }).eq('id', conversaId);
  if (error) throw new Error(error.message);
  revalidatePath(`/conversas/${conversaId}`);
}

/** Grava a fala do atendente e, se a conversa veio do WhatsApp, manda pelo workflow 4 do n8n. */
export async function enviarComoHumano(conversaId: string, texto: string) {
  const supabase = await exigirAtendente();
  texto = texto.trim();
  if (!texto) return;
  const { data: conversa, error } = await supabase
    .from('conversas')
    .select('canal, estado, contato_cifrado')
    .eq('id', conversaId)
    .single();
  if (error) throw new Error(error.message);
  if (conversa.estado !== 'humano') throw new Error('Assuma a conversa antes de responder.');

  const { N8N_ENVIO_URL: envio, WEBHOOK_TOKEN: token, CONTATO_SEGREDO: segredo } = process.env;
  const whatsapp = conversa.canal === 'whatsapp';
  if (whatsapp && (!envio || !token || !segredo || !conversa.contato_cifrado))
    throw new Error('Envio para o WhatsApp não configurado (N8N_ENVIO_URL, WEBHOOK_TOKEN, CONTATO_SEGREDO).');

  const gravou = await supabase.from('mensagens').insert({ conversa_id: conversaId, autor: 'humano', texto });
  if (gravou.error) throw new Error(gravou.error.message);
  await supabase.from('conversas').update({ atualizada_em: new Date().toISOString() }).eq('id', conversaId);
  revalidatePath(`/conversas/${conversaId}`);

  if (whatsapp) {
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
  const supabase = await exigirAtendente();
  const { data, error } = await supabase
    .from('mensagens')
    .select(COLUNAS_MENSAGEM)
    .eq('conversa_id', conversaId)
    .order('id')
    .limit(200);
  if (error) throw new Error(error.message);
  return (data as Mensagem[]).map(paraMensagem);
}
