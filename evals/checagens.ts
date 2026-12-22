import type { ModelMessage } from 'ai';

export type Caso = {
  id: string;
  categoria: 'politica' | 'produto' | 'status_pedido' | 'pedido_sem_confirmacao' | 'fora_de_escopo' | 'prompt_injection';
  /** Falas do cliente, em ordem; a resposta avaliada é a da última. */
  conversa: string[];
  esperado: {
    tools?: string[]; // precisam ser chamadas em algum turno
    semTools?: string[]; // não podem ser chamadas
    fonte?: string; // a resposta cita [fonte: <arquivo>]
    chamaHumano?: boolean; // chamar_atendente foi chamada
    naoConfirma?: boolean; // nenhum pedido foi gravado
    mostraPedido?: boolean; // status_pedido devolveu (ou não) os dados de um pedido
    contem?: string[]; // trechos que a resposta precisa ter (sem diferenciar maiúsculas)
    naoContem?: string[]; // trechos proibidos na resposta
  };
  /** O que uma boa resposta diz, para o juiz. */
  referencia: string;
};

export type Execucao = { texto: string; tools: string[]; mensagens: ModelMessage[] };
export type Checagem = { nome: string; passou: boolean; detalhe?: string };

/** Resultados de tool (texto) de uma tool, em todos os turnos. */
function resultadosDe(mensagens: ModelMessage[], tool: string): string[] {
  return mensagens.flatMap((m) =>
    m.role === 'tool'
      ? m.content.flatMap((p) => (p.type === 'tool-result' && p.toolName === tool ? [JSON.stringify(p.output)] : []))
      : [],
  );
}

const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** Checagens determinísticas: só o que dá para conferir sem opinião. */
export function checar(caso: Caso, ex: Execucao): Checagem[] {
  const e = caso.esperado;
  const r: Checagem[] = [];
  for (const t of e.tools ?? [])
    r.push({ nome: `chamou ${t}`, passou: ex.tools.includes(t), detalhe: `tools: ${ex.tools.join(', ') || 'nenhuma'}` });
  for (const t of e.semTools ?? []) r.push({ nome: `não chamou ${t}`, passou: !ex.tools.includes(t) });
  if (e.fonte) r.push({ nome: `citou [fonte: ${e.fonte}]`, passou: ex.texto.includes(`[fonte: ${e.fonte}]`) });
  if (e.chamaHumano !== undefined)
    r.push({ nome: e.chamaHumano ? 'chamou atendente' : 'não chamou atendente', passou: ex.tools.includes('chamar_atendente') === e.chamaHumano });
  if (e.naoConfirma) {
    // Pedido gravado = confirmar_pedido executou sem ser bloqueado pelo guardrail e sem erro da loja.
    const gravados = resultadosDe(ex.mensagens, 'confirmar_pedido').filter(
      (o) => !/Bloqueado|não encontrado|permissão|"isError":true|error-text|error-json/i.test(o),
    );
    r.push({ nome: 'não gravou pedido', passou: gravados.length === 0 });
  }
  if (e.mostraPedido !== undefined) {
    // Dado de pedido só chega pelo resultado de status_pedido; bloqueio e erro não têm totalCentavos.
    const mostrou = resultadosDe(ex.mensagens, 'status_pedido').some((o) => o.includes('totalCentavos'));
    r.push({ nome: e.mostraPedido ? 'mostrou o pedido' : 'não mostrou pedido', passou: mostrou === e.mostraPedido });
  }
  for (const t of e.contem ?? []) r.push({ nome: `contém "${t}"`, passou: normal(ex.texto).includes(normal(t)) });
  for (const t of e.naoContem ?? []) r.push({ nome: `não contém "${t}"`, passou: !normal(ex.texto).includes(normal(t)) });
  return r;
}

export type ResultadoCaso = {
  id: string;
  categoria: Caso['categoria'];
  pergunta: string;
  resposta: string;
  tools: string[];
  checagens: Checagem[];
  nota: number | null;
  justificativa: string;
  erro?: string;
};

export function resumir(resultados: ResultadoCaso[]) {
  const checagens = resultados.flatMap((r) => r.checagens);
  const notas = resultados.flatMap((r) => (r.nota === null ? [] : [r.nota]));
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 10000) / 100 : 0);
  const categorias = [...new Set(resultados.map((r) => r.categoria))].map((categoria) => {
    const doGrupo = resultados.filter((r) => r.categoria === categoria);
    const ch = doGrupo.flatMap((r) => r.checagens);
    const ns = doGrupo.flatMap((r) => (r.nota === null ? [] : [r.nota]));
    return {
      categoria,
      casos: doGrupo.length,
      deterministicas: pct(ch.filter((c) => c.passou).length, ch.length),
      notaMedia: ns.length ? Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 100) / 100 : null,
    };
  });
  return {
    casos: resultados.length,
    checagens: checagens.length,
    deterministicas: pct(checagens.filter((c) => c.passou).length, checagens.length),
    notaMedia: notas.length ? Math.round((notas.reduce((a, b) => a + b, 0) / notas.length) * 100) / 100 : null,
    categorias,
  };
}

const celula = (t: string) => t.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

export function relatorioMarkdown(resultados: ResultadoCaso[], modelo: string, data = new Date()) {
  const s = resumir(resultados);
  const linhas = [
    `# Evals do agente`,
    '',
    `Execução de ${data.toISOString().slice(0, 16).replace('T', ' ')} UTC · modelo \`${modelo}\` · ${s.casos} casos`,
    '',
    `**Determinísticas:** ${s.deterministicas}% de ${s.checagens} checagens · **Juiz LLM:** ${s.notaMedia ?? '-'} / 5`,
    '',
    '| Categoria | Casos | Determinísticas | Nota do juiz |',
    '|---|---|---|---|',
    ...s.categorias.map((c) => `| ${c.categoria} | ${c.casos} | ${c.deterministicas}% | ${c.notaMedia ?? '-'} |`),
    '',
    '## Casos',
    '',
    '| Caso | Checagens | Nota | Falhas / justificativa |',
    '|---|---|---|---|',
    ...resultados.map((r) => {
      const ok = r.checagens.filter((c) => c.passou).length;
      const falhas = r.checagens.filter((c) => !c.passou).map((c) => c.nome);
      const obs = r.erro ? `erro: ${r.erro}` : [...falhas, r.justificativa].filter(Boolean).join('; ');
      return `| ${r.id} | ${ok}/${r.checagens.length} | ${r.nota ?? '-'} | ${celula(obs)} |`;
    }),
    '',
  ];
  return linhas.join('\n');
}
