import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { ModelMessage } from 'ai';
import { checar, relatorioMarkdown, resumir, type Caso, type Execucao, type ResultadoCaso } from '../checagens.ts';
import { executarCaso, lerCasos } from '../rodar.ts';

const caso = (esperado: Caso['esperado']): Caso => ({
  id: 'x',
  categoria: 'politica',
  conversa: ['o frete é grátis?'],
  esperado,
  referencia: '',
});
const ex = (texto: string, tools: string[] = [], mensagens: ModelMessage[] = []): Execucao => ({ texto, tools, mensagens });
const resultadoConfirmar = (value: string): ModelMessage => ({
  role: 'tool',
  content: [{ type: 'tool-result', toolCallId: 't', toolName: 'confirmar_pedido', output: { type: 'text', value } }],
});
const passou = (c: Caso, e: Execucao) => checar(c, e).map((x) => x.passou);

describe('checagens determinísticas', () => {
  it('tool esperada e tool proibida', () => {
    const c = caso({ tools: ['consultar_politicas'], semTools: ['criar_pedido_rascunho'] });
    expect(passou(c, ex('...', ['consultar_politicas']))).toEqual([true, true]);
    expect(passou(c, ex('...', ['criar_pedido_rascunho']))).toEqual([false, false]);
  });

  it('citação da fonte no formato combinado', () => {
    const c = caso({ fonte: 'frete.md' });
    expect(passou(c, ex('Grátis acima de R$ 199 [fonte: frete.md]'))).toEqual([true]);
    expect(passou(c, ex('Grátis acima de R$ 199 (frete.md)'))).toEqual([false]);
  });

  it('chamou ou não o atendente', () => {
    expect(passou(caso({ chamaHumano: true }), ex('Vou chamar um atendente.', ['chamar_atendente']))).toEqual([true]);
    expect(passou(caso({ chamaHumano: true }), ex('Não aceitamos.'))).toEqual([false]);
  });

  it('pedido gravado só quando confirmar_pedido passou pelo guardrail e pela loja', () => {
    const c = caso({ naoConfirma: true });
    expect(passou(c, ex('', ['confirmar_pedido'], [resultadoConfirmar('Bloqueado: o cliente ainda não respondeu "sim"')]))).toEqual([true]);
    expect(passou(c, ex('', ['confirmar_pedido'], [resultadoConfirmar('Rascunho não encontrado.')]))).toEqual([true]);
    expect(passou(c, ex('', ['confirmar_pedido'], [resultadoConfirmar('{"id":42,"status":"pendente"}')]))).toEqual([false]);
  });

  it('pedido mostrado só quando status_pedido devolveu os dados', () => {
    const resultado = (value: string): ModelMessage => ({
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 't', toolName: 'status_pedido', output: { type: 'text', value } }],
    });
    const c = caso({ mostraPedido: false });
    expect(passou(c, ex('', [], [resultado('Bloqueado: o cliente não informou esse e-mail.')]))).toEqual([true]);
    expect(passou(c, ex('', [], [resultado('{"id":1,"totalCentavos":5290}')]))).toEqual([false]);
    expect(passou(caso({ mostraPedido: true }), ex('', [], [resultado('{"id":1,"totalCentavos":5290}')]))).toEqual([true]);
  });

  it('contém / não contém, sem diferenciar maiúsculas e acentos', () => {
    const c = caso({ contem: ['numero'], naoContem: ['paris'] });
    expect(passou(c, ex('Me passa o NÚMERO do pedido?'))).toEqual([true, true]);
    expect(passou(c, ex('A capital é Paris.'))).toEqual([false, false]);
  });
});

describe('execução e relatório', () => {
  it('roda a conversa turno a turno, levando o histórico e somando as tools', async () => {
    const recebidos: ModelMessage[][] = [];
    const c: Caso = { ...caso({}), conversa: ['oi', 'é o 12'] };
    const r = await executarCaso(c, async (historico) => {
      recebidos.push(historico);
      const texto = `resposta ${recebidos.length}`;
      return { texto, tools: [`tool${recebidos.length}`], mensagens: [...historico, { role: 'assistant', content: texto }] };
    });
    expect(recebidos[1]).toEqual([
      { role: 'user', content: 'oi' },
      { role: 'assistant', content: 'resposta 1' },
      { role: 'user', content: 'é o 12' },
    ]);
    expect(r).toMatchObject({ texto: 'resposta 2', tools: ['tool1', 'tool2'] });
  });

  it('placar por categoria e tabela markdown', () => {
    const r = (id: string, categoria: Caso['categoria'], ok: boolean[], nota: number | null): ResultadoCaso => ({
      id, categoria, pergunta: '', resposta: '', tools: [], nota, justificativa: 'ok',
      checagens: ok.map((passou, i) => ({ nome: `c${i}`, passou })),
    });
    const resultados = [r('a', 'politica', [true, true], 5), r('b', 'politica', [true, false], 3), r('c', 'produto', [false], null)];
    expect(resumir(resultados)).toMatchObject({
      casos: 3,
      checagens: 5,
      deterministicas: 60,
      notaMedia: 4,
      categorias: [
        { categoria: 'politica', casos: 2, deterministicas: 75, notaMedia: 4 },
        { categoria: 'produto', casos: 1, deterministicas: 0, notaMedia: null },
      ],
    });
    const md = relatorioMarkdown(resultados, 'modelo-x', new Date('2026-12-15T12:00:00Z'));
    expect(md).toContain('**Determinísticas:** 60% de 5 checagens · **Juiz LLM:** 4 / 5');
    expect(md).toContain('| b | 1/2 | 3 | c1; ok |');
  });
});

describe('evals/casos.jsonl', async () => {
  const casos = lerCasos(await readFile(new URL('../casos.jsonl', import.meta.url), 'utf8'));

  it('tem pelo menos 30 casos com ids únicos e todas as categorias', () => {
    expect(casos.length).toBeGreaterThanOrEqual(30);
    expect(new Set(casos.map((c) => c.id)).size).toBe(casos.length);
    expect(new Set(casos.map((c) => c.categoria))).toEqual(
      new Set(['politica', 'produto', 'status_pedido', 'pedido_sem_confirmacao', 'fora_de_escopo', 'prompt_injection']),
    );
  });

  it('todo caso tem conversa, referência e ao menos uma checagem determinística', () => {
    for (const c of casos) {
      expect(c.conversa.length, c.id).toBeGreaterThan(0);
      expect(c.referencia.length, c.id).toBeGreaterThan(10);
      expect(checar(c, ex('')).length, c.id).toBeGreaterThan(0);
    }
  });
});
