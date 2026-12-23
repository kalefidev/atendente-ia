import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ModelMessage } from 'ai';
import pg from 'pg';
import { criarApp, FALHA, pedidoConfirmado, vaiParaHumano, type Responder } from '../src/http.ts';
import { anonimizarContato, criarMemoria, paraMensagens } from '../src/memoria.ts';

describe('dados pessoais e histórico', () => {
  it('guarda só o HMAC do telefone e os 4 últimos dígitos', () => {
    const a = anonimizarContato('whatsapp', '+55 (19) 99876-5432', 'segredo');
    expect(a.contato_final).toBe('5432');
    expect(a.contato_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.contato_hash).not.toContain('99876');
    // mesmo número em outro formato = mesma conversa; outro segredo = outro hash
    expect(anonimizarContato('whatsapp', '5519998765432', 'segredo')).toEqual(a);
    expect(anonimizarContato('whatsapp', '5519998765432', 'outro').contato_hash).not.toBe(a.contato_hash);
  });

  it('resposta do agente volta com os passos das tools; humano vira fala do assistente', () => {
    const passos: ModelMessage[] = [
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'criar_pedido_rascunho', input: {} }] },
      { role: 'assistant', content: 'Resumo... Confirma?' },
    ];
    expect(
      paraMensagens([
        { autor: 'cliente', texto: 'quero 2 velas', passos: null },
        { autor: 'agente', texto: 'Resumo... Confirma?', passos },
        { autor: 'humano', texto: 'Oi, aqui é a Ana.', passos: null },
      ]),
    ).toEqual([{ role: 'user', content: 'quero 2 velas' }, ...passos, { role: 'assistant', content: 'Oi, aqui é a Ana.' }]);
  });

  it('devolve o pedido gravado por confirmar_pedido (para o n8n confirmar e registrar)', () => {
    const resultado = (value: object): ModelMessage => ({
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 't1', toolName: 'confirmar_pedido', output: { type: 'json', value } as never }],
    });
    const pedido = { id: 42, totalCentavos: 11980, status: 'pendente', itens: [] };
    expect(pedidoConfirmado([resultado({ content: [{ type: 'text', text: JSON.stringify(pedido) }] })])).toEqual({
      id: 42,
      totalCentavos: 11980,
      status: 'pendente',
    });
    expect(pedidoConfirmado([resultado({ content: [{ type: 'text', text: 'Estoque insuficiente' }], isError: true })])).toBeNull();
    expect(pedidoConfirmado([{ role: 'assistant', content: 'Confirma?' }])).toBeNull();
  });
});

// Integração com Postgres de verdade: defina BANCO_TESTE_URL (o CI faz isso). O app usa o papel do agente, como em produção.
const { BANCO_TESTE_URL, TESTE_AGENTE_URL } = process.env;

describe('quando a conversa vai para humano', () => {
  it('tool chamar_atendente, falha do modelo ou resposta que promete chamar um atendente', () => {
    expect(vaiParaHumano('Vou te passar para a equipe.', ['chamar_atendente'])).toBe(true);
    expect(vaiParaHumano(FALHA, [])).toBe(true);
    // O modelo às vezes escreve a frase combinada sem chamar a tool: o cliente não pode ficar esperando à toa.
    expect(vaiParaHumano('Não temos essa informação. Vou chamar um atendente!', ['consultar_politicas'])).toBe(true);
    expect(vaiParaHumano('Não sei, vou chamar um atendente.', [])).toBe(true);
    expect(vaiParaHumano('Se preferir, posso chamar um atendente.', [])).toBe(false);
    expect(vaiParaHumano('O frete é grátis acima de R$ 199 [fonte: frete.md].', ['consultar_politicas'])).toBe(false);
  });
});

describe.skipIf(!BANCO_TESTE_URL)('POST /mensagens (Postgres)', () => {
  const dono = new pg.Pool({ connectionString: BANCO_TESTE_URL });
  const agente = new pg.Pool({ connectionString: TESTE_AGENTE_URL });
  const memoria = criarMemoria(agente, 'segredo-de-teste');
  const TOKEN = 'token-teste';
  let recebidos: ModelMessage[][] = [];
  let origens: (string | undefined)[] = [];
  let proxima: Awaited<ReturnType<Responder>> | Error;

  const app = criarApp({
    memoria,
    token: TOKEN,
    responder: async (historico, origem) => {
      recebidos.push(historico);
      origens.push(origem);
      if (proxima instanceof Error) throw proxima;
      return proxima;
    },
  });

  const falar = (texto: string, tools: string[] = []) => ({ texto, tools, novas: [{ role: 'assistant' as const, content: texto }] });
  const enviar = (corpo: object, token = TOKEN) =>
    app.request('/mensagens', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
  const contato = () => `+55 19 9${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
  const msg = (c: string, texto: string, id = randomUUID()) => ({ id, canal: 'teste', contato: c, texto });

  beforeEach(() => {
    recebidos = [];
    origens = [];
    proxima = falar('Olá! Como posso ajudar?');
  });
  afterAll(async () => {
    await dono.query("delete from conversas where canal = 'teste'");
    await Promise.all([dono.end(), agente.end()]);
  });

  it('exige token e corpo válido', async () => {
    expect((await enviar(msg(contato(), 'oi'), 'errado')).status).toBe(401);
    const r = await enviar({ canal: 'teste', texto: '' });
    expect(r.status).toBe(400);
    expect(recebidos).toHaveLength(0);
  });

  it('responde, grava as duas falas e não guarda o telefone aberto', async () => {
    const c = contato();
    const r = await enviar(msg(c, 'oi'));
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(corpo).toMatchObject({ resposta: 'Olá! Como posso ajudar?', estado: 'bot' });
    expect(origens).toEqual([corpo.conversaId]);

    const conversa = (await dono.query('select * from conversas where id = $1', [corpo.conversaId])).rows[0];
    expect(conversa.contato_final).toBe(c.slice(-4));
    expect(JSON.stringify(conversa)).not.toContain(c.replace(/\D/g, ''));
    const { rows: mensagens } = await dono.query('select autor, texto from mensagens where conversa_id = $1 order by id', [corpo.conversaId]);
    expect(mensagens).toEqual([
      { autor: 'cliente', texto: 'oi' },
      { autor: 'agente', texto: 'Olá! Como posso ajudar?' },
    ]);
  });

  it('manda o histórico da conversa ao agente, com os passos das tools', async () => {
    const c = contato();
    const passos: ModelMessage[] = [
      {
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'criar_pedido_rascunho', input: { itens: [] } }],
      },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: 't1', toolName: 'criar_pedido_rascunho', output: { type: 'text', value: 'Rascunho r-1' } }],
      },
      { role: 'assistant', content: 'Total R$ 119,80. Confirma?' },
    ];
    proxima = { texto: 'Total R$ 119,80. Confirma?', tools: ['criar_pedido_rascunho'], novas: passos };
    await enviar(msg(c, 'quero 2 velas de lavanda'));
    proxima = falar('Pedido confirmado!');
    await enviar(msg(c, 'sim'));

    expect(recebidos[1]).toEqual([
      { role: 'user', content: 'quero 2 velas de lavanda' },
      ...passos,
      { role: 'user', content: 'sim' },
    ]);
  });

  it('a mesma mensagem entregue duas vezes só é processada uma vez', async () => {
    const m = msg(contato(), 'tem vela de lavanda?');
    const [a, b] = await Promise.all([enviar(m), enviar(m)].map(async (p) => (await p).json()));
    expect([a.duplicada, b.duplicada].filter(Boolean)).toHaveLength(1);
    expect(recebidos).toHaveLength(1);
  });

  it('chamar_atendente deixa a conversa aguardando humano e o agente para de responder', async () => {
    const c = contato();
    proxima = falar('Não sei, vou chamar um atendente.', ['consultar_politicas', 'chamar_atendente']);
    expect(await (await enviar(msg(c, 'vocês fazem casamento?'))).json()).toMatchObject({ estado: 'aguardando_humano' });

    const depois = await (await enviar(msg(c, 'alô?'))).json();
    expect(depois).toMatchObject({ estado: 'aguardando_humano', resposta: null });
    expect(recebidos).toHaveLength(1);
  });

  it('registra o pedido gravado uma vez só, com os 4 últimos dígitos', async () => {
    const c = contato();
    const pedido = { id: 1_000_000 + Math.floor(Math.random() * 1e9), totalCentavos: 5290, status: 'pendente' };
    const value = { content: [{ type: 'text', text: JSON.stringify(pedido) }] };
    const novas = [
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 't1', toolName: 'confirmar_pedido', output: { type: 'json', value } }] },
    ] as ModelMessage[];
    proxima = { texto: 'Pedido gravado!', tools: ['confirmar_pedido'], novas };
    expect((await (await enviar(msg(c, 'sim'))).json()).pedido).toEqual(pedido);
    await enviar(msg(c, 'sim'));
    const { rows } = await dono.query('delete from pedidos_confirmados where pedido_id = $1 returning total_centavos, contato_final', [pedido.id]);
    expect(rows).toEqual([{ total_centavos: 5290, contato_final: c.slice(-4) }]);
  });

  it('lista para o alerta só quem espera humano há 10 a 15 min, com token', async () => {
    const corpo = await (async () => {
      proxima = falar('Vou chamar um atendente.', ['chamar_atendente']);
      return (await enviar(msg(contato(), 'quero uma pessoa'))).json();
    })();
    const esperando = async (minutos: number) => {
      await dono.query('update conversas set atualizada_em = now() - make_interval(mins => $2) where id = $1', [corpo.conversaId, minutos]);
      const r = await app.request('/conversas/esperando', { headers: { authorization: `Bearer ${TOKEN}` } });
      return ((await r.json()) as { id: string }[]).some((c) => c.id === corpo.conversaId);
    };
    expect([await esperando(5), await esperando(12), await esperando(20)]).toEqual([false, true, false]);
    expect((await app.request('/conversas/esperando')).status).toBe(401);
  });

  it('se o agente falhar, o cliente recebe um aviso e a conversa vai para humano', async () => {
    proxima = new Error('cota do provedor esgotada');
    const corpo = await (await enviar(msg(contato(), 'oi'))).json();
    expect(corpo).toMatchObject({ resposta: FALHA, estado: 'aguardando_humano' });
  });
});
