import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { embedMany, type EmbeddingModel } from 'ai';
import { criarEmbedder, DIMENSOES } from '../provedor.ts';
import { criarSupabase, type Supabase } from '../supabase.ts';
import { dividir } from './dividir.ts';

export const PASTA_DOCS = fileURLToPath(new URL('../../../../docs-loja/', import.meta.url));

type Resultado = { arquivo: string; situacao: 'sem mudança' | 'indexado' | 'removido'; trechos: number };

function ok<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

/** Indexa os .md da pasta. Arquivo com o mesmo hash é pulado; mudou, é refeito; sumiu, é apagado. */
export async function indexar(supabase: Supabase, embedder: EmbeddingModel, pasta = PASTA_DOCS): Promise<Resultado[]> {
  const arquivos = (await readdir(pasta)).filter((a) => a.endsWith('.md')).sort();
  const existentes = ok(await supabase.from('documentos').select('id, arquivo, hash')) as {
    id: number;
    arquivo: string;
    hash: string;
  }[];
  const resultado: Resultado[] = [];

  for (const arquivo of arquivos) {
    const texto = await readFile(`${pasta}/${arquivo}`, 'utf8');
    const hash = createHash('sha256').update(texto).digest('hex');
    const atual = existentes.find((d) => d.arquivo === arquivo);
    if (atual?.hash === hash) {
      resultado.push({ arquivo, situacao: 'sem mudança', trechos: 0 });
      continue;
    }
    // Embeddings primeiro: se a API falhar, o índice antigo continua lá.
    const trechos = dividir(texto);
    const { embeddings } = await embedMany({
      model: embedder,
      values: trechos,
      dimensions: DIMENSOES,
      providerOptions: { google: { taskType: 'RETRIEVAL_DOCUMENT' } },
    });
    if (atual) ok(await supabase.from('documentos').delete().eq('id', atual.id));
    const doc = ok(await supabase.from('documentos').insert({ arquivo, hash }).select('id').single()) as { id: number };
    ok(
      await supabase.from('chunks').insert(
        trechos.map((conteudo, ordem) => ({
          documento_id: doc.id,
          ordem,
          conteudo,
          embedding: JSON.stringify(embeddings[ordem]),
        })),
      ),
    );
    resultado.push({ arquivo, situacao: 'indexado', trechos: trechos.length });
  }

  const sumiram = existentes.filter((d) => !arquivos.includes(d.arquivo));
  if (sumiram.length) ok(await supabase.from('documentos').delete().in('id', sumiram.map((d) => d.id)));
  return [...resultado, ...sumiram.map((d) => ({ arquivo: d.arquivo, situacao: 'removido' as const, trechos: 0 }))];
}

if (import.meta.main) {
  const resultado = await indexar(criarSupabase(), criarEmbedder());
  console.table(resultado);
}
