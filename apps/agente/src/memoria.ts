import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { ModelMessage } from 'ai';
import type { Supabase } from './supabase.ts';

export type Estado = 'bot' | 'aguardando_humano' | 'humano';
export type Autor = 'cliente' | 'agente' | 'humano';
export type Conversa = { id: string; estado: Estado };
type Linha = { autor: Autor; texto: string; passos: ModelMessage[] | null };

/** Dado pessoal mínimo: HMAC do contato (não dá para reverter sem o segredo) + 4 últimos dígitos. */
export function anonimizarContato(canal: string, contato: string, segredo: string) {
  const digitos = contato.replace(/\D/g, '') || contato.trim();
  return {
    contato_hash: createHmac('sha256', segredo).update(`${canal}:${digitos}`).digest('hex'),
    contato_final: digitos.slice(-4),
  };
}

const chaveCifra = (segredo: string) => createHash('sha256').update(`contato:${segredo}`).digest();

/** O número só é lido de volta para o atendente responder no WhatsApp; no banco fica cifrado (AES-256-GCM). */
export function cifrarContato(contato: string, segredo: string) {
  const iv = randomBytes(12);
  const cifra = createCipheriv('aes-256-gcm', chaveCifra(segredo), iv);
  const dados = Buffer.concat([cifra.update(contato, 'utf8'), cifra.final()]);
  return Buffer.concat([iv, cifra.getAuthTag(), dados]).toString('base64');
}

/** Linhas do banco → mensagens do modelo. Resposta do agente volta com os passos (tools) quando houver. */
export function paraMensagens(linhas: Linha[]): ModelMessage[] {
  return linhas.flatMap((l): ModelMessage[] => {
    if (l.autor === 'cliente') return [{ role: 'user', content: l.texto }];
    if (l.passos?.length) return l.passos;
    return [{ role: 'assistant', content: l.texto }];
  });
}

function ok<T>({ data, error }: { data: T; error: { message: string; code?: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

export function criarMemoria(supabase: Supabase, segredo: string) {
  return {
    async abrirConversa(canal: string, contato: string): Promise<Conversa> {
      const dados = { canal, ...anonimizarContato(canal, contato, segredo), contato_cifrado: cifrarContato(contato, segredo) };
      // upsert com ignoreDuplicates não devolve a linha que já existia: busca depois.
      ok(await supabase.from('conversas').upsert(dados, { onConflict: 'canal,contato_hash', ignoreDuplicates: true }));
      return ok(
        await supabase
          .from('conversas')
          .select('id, estado')
          .eq('canal', canal)
          .eq('contato_hash', dados.contato_hash)
          .single(),
      ) as Conversa;
    },

    /** Grava a mensagem. Devolve false se o id externo já foi recebido (webhook repetido). */
    async registrar(conversaId: string, autor: Autor, texto: string, extra: { idExterno?: string; passos?: ModelMessage[] } = {}) {
      const { error } = await supabase.from('mensagens').insert({
        conversa_id: conversaId,
        autor,
        texto,
        id_externo: extra.idExterno ?? null,
        passos: extra.passos ?? null,
      });
      if (error?.code === '23505') return false;
      if (error) throw new Error(error.message);
      ok(await supabase.from('conversas').update({ atualizada_em: new Date().toISOString() }).eq('id', conversaId));
      return true;
    },

    /** Últimas `n` mensagens da conversa, da mais antiga para a mais nova, prontas para o modelo. */
    async historico(conversaId: string, n: number): Promise<ModelMessage[]> {
      const linhas = ok(
        await supabase
          .from('mensagens')
          .select('autor, texto, passos')
          .eq('conversa_id', conversaId)
          .order('id', { ascending: false })
          .limit(n),
      ) as Linha[];
      // A janela começa sempre numa fala do cliente (alguns provedores recusam histórico começando pelo modelo).
      const inicio = linhas.reverse().findIndex((l) => l.autor === 'cliente');
      return inicio === -1 ? [] : paraMensagens(linhas.slice(inicio));
    },

    async mudarEstado(conversaId: string, estado: Estado) {
      ok(await supabase.from('conversas').update({ estado }).eq('id', conversaId));
    },
  };
}

export type Memoria = ReturnType<typeof criarMemoria>;
