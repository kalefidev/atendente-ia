import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { embedMany, type EmbeddingModel } from 'ai';
import { criarBanco, type Banco } from '../banco.ts';
import { criarEmbedder, DIMENSOES } from '../provedor.ts';
import { dividir } from './dividir.ts';

export const PASTA_DOCS = fileURLToPath(new URL('../../../../docs-loja/', import.meta.url));

type Resultado = { arquivo: string; situacao: 'sem mudança' | 'indexado' | 'removido'; trechos: number };

/** Indexa os .md da pasta. Arquivo com o mesmo hash é pulado; mudou, é refeito; sumiu, é apagado. */
export async function indexar(banco: Banco, embedder: EmbeddingModel, pasta = PASTA_DOCS): Promise<Resultado[]> {
  const arquivos = (await readdir(pasta)).filter((a) => a.endsWith('.md')).sort();
  const { rows: existentes } = await banco.query<{ id: string; arquivo: string; hash: string }>('select id, arquivo, hash from documentos');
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
    // Um comando só: ou troca o documento inteiro, ou nada muda.
    await banco.query(
      `with doc as (
         insert into documentos (arquivo, hash) values ($1, $2)
         on conflict (arquivo) do update set hash = excluded.hash, indexado_em = now()
         returning id
       ), antigos as (
         delete from chunks using documentos d where d.id = chunks.documento_id and d.arquivo = $1
       )
       insert into chunks (documento_id, ordem, conteudo, embedding)
       select doc.id, t.ordem - 1, t.conteudo, t.embedding::vector
       from doc, unnest($3::text[], $4::text[]) with ordinality as t (conteudo, embedding, ordem)`,
      [arquivo, hash, trechos, embeddings.map((e) => JSON.stringify(e))],
    );
    resultado.push({ arquivo, situacao: 'indexado', trechos: trechos.length });
  }

  const sumiram = existentes.filter((d) => !arquivos.includes(d.arquivo));
  await banco.query('delete from documentos where id = any($1)', [sumiram.map((d) => d.id)]);
  return [...resultado, ...sumiram.map((d) => ({ arquivo: d.arquivo, situacao: 'removido' as const, trechos: 0 }))];
}

if (import.meta.main) {
  // Quem indexa é o dono do banco: o papel do agente só lê as políticas.
  const banco = criarBanco(process.env.BANCO_DONO_URL);
  console.table(await indexar(banco, criarEmbedder()));
  await banco.end();
}
