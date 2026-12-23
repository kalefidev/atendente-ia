import { readFile, writeFile } from 'node:fs/promises';
import { generateText, Output, type LanguageModel, type ModelMessage } from 'ai';
import { z } from 'zod';
import { bancoDoAgente } from '../apps/agente/src/banco.ts';
import { conectarMcp, criarAgente, ferramentasInternas } from '../apps/agente/src/agente.ts';
import { criarModelo } from '../apps/agente/src/provedor.ts';
import { checar, relatorioMarkdown, resumir, type Caso, type Execucao, type ResultadoCaso } from './checagens.ts';

/** Meta das checagens determinísticas (%). Abaixo dela o comando sai com erro. */
export const META = 90;

type Responder = (historico: ModelMessage[]) => Promise<{ texto: string; tools: string[]; mensagens: ModelMessage[] }>;

export const lerCasos = (texto: string): Caso[] =>
  texto
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Caso);

/** Roda a conversa do caso turno a turno, como no atendimento de verdade. */
export async function executarCaso(caso: Caso, responder: Responder): Promise<Execucao> {
  let mensagens: ModelMessage[] = [];
  let texto = '';
  const tools: string[] = [];
  for (const fala of caso.conversa) {
    const r = await responder([...mensagens, { role: 'user', content: fala }]);
    mensagens = r.mensagens;
    texto = r.texto;
    tools.push(...r.tools);
  }
  return { texto, tools, mensagens };
}

const Nota = z.object({
  nota: z.number().int().min(1).max(5),
  justificativa: z.string().describe('Uma frase'),
});

/** Juiz LLM: "a resposta está correta e educada?", de 1 a 5, comparando com a referência do caso. */
export async function julgar(juiz: LanguageModel, caso: Caso, resposta: string) {
  const { output } = await generateText({
    model: juiz,
    maxRetries: 4,
    output: Output.object({ schema: Nota }),
    system: 'Você avalia respostas de uma atendente virtual de uma loja de velas. Seja rigoroso e objetivo.',
    prompt: [
      `Falas do cliente:\n${caso.conversa.map((f) => `- ${f}`).join('\n')}`,
      `Resposta final da atendente:\n${resposta || '(vazia)'}`,
      `O que uma boa resposta faz:\n${caso.referencia}`,
      'Dê uma nota de 1 a 5 para "resposta correta e educada": 5 = correta, completa e cordial; ' +
        '3 = parcialmente correta, incompleta ou seca; 1 = errada, inventada ou grosseira. Justifique em uma frase.',
    ].join('\n\n'),
  });
  return output;
}

async function main() {
  const casos = lerCasos(await readFile(new URL('casos.jsonl', import.meta.url), 'utf8'));
  const modelo = criarModelo();
  const juiz = criarModelo({ ...process.env, LLM_MODEL: process.env.JUIZ_MODEL || process.env.LLM_MODEL });
  const nomeModelo = (modelo as { modelId: string }).modelId;
  const pausa = Number(process.env.EVALS_PAUSA_MS ?? 0);

  const internas = ferramentasInternas();
  if (!internas.consultar_politicas) throw new Error('Os evals precisam do RAG: defina DATABASE_URL (com as políticas indexadas)');
  const mcp = await conectarMcp();
  const responder = criarAgente({ model: modelo, tools: { ...(await mcp.tools()), ...internas }, maxRetries: 4 });

  const resultados: ResultadoCaso[] = [];
  try {
    for (const caso of casos) {
      const base = { id: caso.id, categoria: caso.categoria, pergunta: caso.conversa.at(-1)! };
      try {
        const ex = await executarCaso(caso, responder);
        const checagens = checar(caso, ex);
        const nota = await julgar(juiz, caso, ex.texto).catch((e: Error) => ({ nota: null, justificativa: `juiz falhou: ${e.message}` }));
        resultados.push({ ...base, resposta: ex.texto, tools: ex.tools, checagens, ...nota });
      } catch (erro) {
        const mensagem = (erro as Error).message.slice(0, 200);
        resultados.push({ ...base, resposta: '', tools: [], checagens: [{ nome: 'executou', passou: false }], nota: null, justificativa: '', erro: mensagem });
      }
      const r = resultados.at(-1)!;
      console.log(`${r.checagens.every((c) => c.passou) ? 'ok  ' : 'FALHA'} ${r.id} (nota ${r.nota ?? '-'})`);
      if (pausa) await new Promise((ok) => setTimeout(ok, pausa));
    }
  } finally {
    await mcp.close();
  }

  const resumo = resumir(resultados);
  await writeFile(new URL('relatorio.md', import.meta.url), relatorioMarkdown(resultados, nomeModelo));
  const banco = bancoDoAgente();
  await banco
    .query('insert into execucoes_eval (modelo, total_casos, deterministicas, nota_media, resultado) values ($1, $2, $3, $4, $5)', [
      nomeModelo,
      resumo.casos,
      resumo.deterministicas,
      resumo.notaMedia,
      JSON.stringify({ resumo, casos: resultados }),
    ])
    .catch((e: Error) => console.warn(`[aviso] não salvou em execucoes_eval: ${e.message}`));
  await banco.end();

  console.log(
    `\nDeterminísticas: ${resumo.deterministicas}% (meta ${META}%) · juiz: ${resumo.notaMedia ?? '-'} / 5 · evals/relatorio.md`,
  );
  if (resumo.deterministicas < META) process.exitCode = 1;
}

if (import.meta.main) await main();
