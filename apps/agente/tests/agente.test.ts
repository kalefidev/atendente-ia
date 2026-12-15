import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { MockLanguageModelV4 } from 'ai/test';
import type { ModelMessage } from 'ai';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { LanguageModelV4CallOptions, LanguageModelV4GenerateResult } from '@ai-sdk/provider';
import { criarServidor } from '@atendente/mcp-loja';
import { conectarMcp, criarAgente } from '../src/agente.ts';
import { clienteConfirmou } from '../src/guardrails.ts';

const API = 'http://loja.teste';
const lavanda = { id: 1, slug: 'vela-lavanda', nome: 'Vela de Lavanda', precoCentavos: 4990, estoque: 3 };
let pedidosGravados: unknown[] = [];

const msw = setupServer(
  http.get(`${API}/produtos`, () => HttpResponse.json({ itens: [lavanda], total: 1 })),
  http.get(`${API}/produtos/:slug`, () => HttpResponse.json(lavanda)),
  http.post(`${API}/pedidos`, async ({ request }) => {
    pedidosGravados.push(await request.json());
    return HttpResponse.json({ id: 42, status: 'pendente' }, { status: 201 });
  }),
);
beforeAll(() => msw.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  msw.resetHandlers();
  pedidosGravados = [];
});
afterAll(() => msw.close());

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const chamar = (toolName: string, input: object): LanguageModelV4GenerateResult => ({
  content: [{ type: 'tool-call', toolCallId: `c-${toolName}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: 'tool-calls', raw: undefined },
  usage,
  warnings: [],
});
const falar = (text: string): LanguageModelV4GenerateResult => ({
  content: [{ type: 'text', text }],
  finishReason: { unified: 'stop', raw: undefined },
  usage,
  warnings: [],
});

/** Modelo falso que segue um roteiro; cada passo pode ler o prompt (ex.: o id do rascunho). */
function modeloFalso(...passos: ((prompt: string) => LanguageModelV4GenerateResult)[]) {
  return new MockLanguageModelV4({
    doGenerate: async (opcoes: LanguageModelV4CallOptions) => passos.shift()!(JSON.stringify(opcoes.prompt)),
  });
}

async function agenteCom(model: MockLanguageModelV4) {
  const [servidor, cliente] = InMemoryTransport.createLinkedPair();
  await criarServidor({ baseUrl: API }).connect(servidor);
  const mcp = await conectarMcp({}, cliente);
  return criarAgente({ model, tools: await mcp.tools() });
}

const usuario = (content: string): ModelMessage => ({ role: 'user', content });
const idDoRascunho = (prompt: string) => prompt.match(/Rascunho ([0-9a-f-]{36})/)![1];

describe('agente', () => {
  it('chama buscar_produtos e responde com o resultado', async () => {
    const model = modeloFalso(
      () => chamar('buscar_produtos', { busca: 'lavanda' }),
      (prompt) => falar(prompt.includes('Vela de Lavanda') ? 'Temos sim: Vela de Lavanda, R$ 49,90.' : 'Não achei.'),
    );
    const r = await (await agenteCom(model))([usuario('tem vela de lavanda?')]);
    expect(r.texto).toBe('Temos sim: Vela de Lavanda, R$ 49,90.');
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(r.tools).toEqual(['buscar_produtos']);
    // só o turno novo (chamada, resultado, resposta) vai para a memória
    expect(r.novas.map((m) => m.role)).toEqual(['assistant', 'tool', 'assistant']);
  });

  it('não confirma pedido sem "sim" e confirma depois do "sim"', async () => {
    let rascunhoId = '';
    const model = modeloFalso(
      () => chamar('criar_pedido_rascunho', { itens: [{ slug: 'vela-lavanda', qtd: 2 }] }),
      (prompt) => ((rascunhoId = idDoRascunho(prompt)), falar('Resumo: 2x Vela de Lavanda, R$ 99,80. Confirma?')),
      // modelo "apressado" tenta confirmar sem o cliente ter dito sim
      () => chamar('confirmar_pedido', { rascunhoId }),
      (prompt) => falar(prompt.includes('Bloqueado') ? 'Preciso do seu "sim" para confirmar.' : 'Confirmado!'),
      () => chamar('confirmar_pedido', { rascunhoId }),
      () => falar('Pedido ped-42 confirmado!'),
    );
    const responder = await agenteCom(model);

    let r = await responder([usuario('quero 2 velas de lavanda')]);
    expect(pedidosGravados).toHaveLength(0);

    r = await responder([...r.mensagens, usuario('hmm, quanto fica o frete?')]);
    expect(r.texto).toBe('Preciso do seu "sim" para confirmar.');
    expect(pedidosGravados).toHaveLength(0);

    r = await responder([...r.mensagens, usuario('sim')]);
    expect(r.texto).toBe('Pedido ped-42 confirmado!');
    expect(pedidosGravados).toEqual([{ itens: [{ produtoId: 1, qtd: 2 }] }]);
  });

  it('para no limite de passos', async () => {
    const model = modeloFalso(...Array.from({ length: 20 }, () => () => chamar('buscar_produtos', {})));
    await (await agenteCom(model))([usuario('oi')]);
    expect(model.doGenerateCalls).toHaveLength(6);
  });
});

describe('clienteConfirmou', () => {
  it.each(['sim', 'Sim, pode', 'confirmo', 'pode confirmar'])('aceita "%s"', (t) => expect(clienteConfirmou(t)).toBe(true));
  it.each(['não', 'sim? não sei', 'talvez', 'simplesmente não', 'quero sim mais uma'])('recusa "%s"', (t) =>
    expect(clienteConfirmou(t)).toBe(false),
  );
});
