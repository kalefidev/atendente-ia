import { embed, tool, type EmbeddingModel } from 'ai';
import { z } from 'zod';
import { DIMENSOES } from '../provedor.ts';
import type { Supabase } from '../supabase.ts';

export type Trecho = { arquivo: string; conteudo: string; similaridade: number };
export type Buscar = (pergunta: string) => Promise<Trecho[]>;

export const SEM_CONTEXTO =
  'Nenhum trecho das políticas responde a isso. Não invente: diga ao cliente "Não sei, vou chamar um atendente." ' +
  'e chame chamar_atendente.';

/** Junta os trechos com a fonte de cada um, no formato que o modelo deve citar. */
export function montarContexto(trechos: Trecho[]): string {
  if (!trechos.length) return SEM_CONTEXTO;
  const blocos = trechos.map((t) => `[fonte: ${t.arquivo}]\n${t.conteudo.trim()}`);
  return `${blocos.join('\n\n---\n\n')}\n\nResponda só com base nesses trechos e cite a fonte usada no formato [fonte: arquivo].`;
}

export function criarConsultarPoliticas(buscar: Buscar) {
  return tool({
    description:
      'Consulta as políticas da loja (trocas, frete, prazos, pagamento, cuidados com velas, privacidade). ' +
      'Devolve trechos com a fonte para citar.',
    inputSchema: z.object({ pergunta: z.string().min(3).describe('A dúvida do cliente, com as palavras dele') }),
    execute: async ({ pergunta }) => montarContexto(await buscar(pergunta)),
  });
}

/** Busca no pgvector: embedding da pergunta + função match_chunks. */
export function buscarNoSupabase(supabase: Supabase, embedder: EmbeddingModel, quantos = 4, minimo = 0.62): Buscar {
  return async (pergunta) => {
    const { embedding } = await embed({
      model: embedder,
      value: pergunta,
      dimensions: DIMENSOES,
      providerOptions: { google: { taskType: 'RETRIEVAL_QUERY' } },
    });
    const { data, error } = await supabase.rpc('match_chunks', {
      query_embedding: JSON.stringify(embedding),
      match_count: quantos,
      min_similarity: minimo,
    });
    if (error) throw new Error(`Busca nas políticas falhou: ${error.message}`);
    return data as Trecho[];
  };
}
