import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AddressInfo } from 'node:net';
import { criarServidor, criarServidorHttp } from '../src/index.ts';

const API = 'http://loja.teste';
const lavanda = { id: 1, slug: 'vela-lavanda', nome: 'Vela de Lavanda', precoCentavos: 4990, estoque: 3 };
let pedidoRecebido: unknown;

const msw = setupServer(
  http.get(`${API}/produtos`, ({ request }) => {
    const busca = new URL(request.url).searchParams.get('busca') ?? '';
    return HttpResponse.json({ itens: lavanda.nome.toLowerCase().includes(busca) ? [lavanda] : [], total: 1 });
  }),
  http.get(`${API}/produtos/:slug`, ({ params }) =>
    params.slug === lavanda.slug
      ? HttpResponse.json(lavanda)
      : HttpResponse.json({ erro: { codigo: 'PRODUTO_NAO_ENCONTRADO', mensagem: 'Produto não encontrado' } }, { status: 404 }),
  ),
  http.get(`${API}/pedidos/:id`, ({ params }) => HttpResponse.json({ id: Number(params.id), status: 'enviado' })),
  http.post(`${API}/pedidos`, async ({ request }) => {
    pedidoRecebido = await request.json();
    return HttpResponse.json({ id: 42, status: 'pendente', totalCentavos: 9980 }, { status: 201 });
  }),
);

// Chamadas ao servidor HTTP local do teste passam direto; o resto precisa de handler.
beforeAll(() =>
  msw.listen({
    onUnhandledFrame({ frame, defaults }) {
      const url = (frame.data as { request?: Request }).request?.url ?? '';
      if (!url.startsWith('http://127.0.0.1')) defaults.error();
    },
  }),
);
afterEach(() => msw.resetHandlers());
afterAll(() => msw.close());

async function conectar(timeoutMs?: number) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await criarServidor({ baseUrl: API, timeoutMs, segredo: 'teste' }).connect(a);
  const cliente = new Client({ name: 'teste', version: '1.0.0' });
  await cliente.connect(b);
  return cliente;
}

const textoDe = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { text: string }[])[0].text;

describe('servidor MCP da loja', () => {
  it('expõe as 5 tools', async () => {
    const { tools } = await (await conectar()).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['buscar_produtos', 'confirmar_pedido', 'criar_pedido_rascunho', 'status_pedido', 'ver_produto'],
    );
  });

  it('buscar_produtos repassa a busca para a API', async () => {
    const r = await (await conectar()).callTool({ name: 'buscar_produtos', arguments: { busca: 'lavanda' } });
    expect(JSON.parse(textoDe(r)).itens[0].nome).toBe('Vela de Lavanda');
  });

  it('ver_produto traduz 404 em texto útil', async () => {
    const r = await (await conectar()).callTool({ name: 'ver_produto', arguments: { slug: 'nao-existe' } });
    expect(r.isError).toBe(true);
    expect(textoDe(r)).toBe('Produto não encontrado');
  });

  it('status_pedido consulta o pedido', async () => {
    const r = await (await conectar()).callTool({ name: 'status_pedido', arguments: { pedidoId: 7 } });
    expect(JSON.parse(textoDe(r))).toEqual({ id: 7, status: 'enviado' });
  });

  it('timeout da API vira mensagem para o modelo', async () => {
    msw.use(http.get(`${API}/produtos/:slug`, async () => { await delay('infinite'); return HttpResponse.json({}); }));
    const r = await (await conectar(50)).callTool({ name: 'ver_produto', arguments: { slug: 'x' } });
    expect(r.isError).toBe(true);
    expect(textoDe(r)).toMatch(/demorou demais/);
  });

  it('pedido em 2 fases: rascunho não grava, confirmar grava', async () => {
    pedidoRecebido = undefined;
    const cliente = await conectar();
    const r = await cliente.callTool({
      name: 'criar_pedido_rascunho',
      arguments: { itens: [{ slug: 'vela-lavanda', qtd: 2 }] },
    });
    expect(textoDe(r)).toMatch(/Total: R\$\s?99,80/);
    expect(pedidoRecebido).toBeUndefined();

    const rascunhoId = textoDe(r).match(/Rascunho (\S+)/)![1];
    const c = await cliente.callTool({ name: 'confirmar_pedido', arguments: { rascunhoId } });
    expect(JSON.parse(textoDe(c)).id).toBe(42);
    expect(pedidoRecebido).toEqual({ itens: [{ produtoId: 1, qtd: 2 }] });

    const deNovo = await cliente.callTool({ name: 'confirmar_pedido', arguments: { rascunhoId } });
    expect(deNovo.isError).toBe(true);
  });

  it('rascunho soma o mesmo produto repetido (a API recusa repetição)', async () => {
    pedidoRecebido = undefined;
    const cliente = await conectar();
    const r = await cliente.callTool({
      name: 'criar_pedido_rascunho',
      arguments: { itens: [{ slug: 'vela-lavanda', qtd: 1 }, { slug: 'vela-lavanda', qtd: 1 }] },
    });
    const rascunhoId = textoDe(r).match(/Rascunho (\S+)/)![1];
    await cliente.callTool({ name: 'confirmar_pedido', arguments: { rascunhoId } });
    expect(pedidoRecebido).toEqual({ itens: [{ produtoId: 1, qtd: 2 }] });
  });

  it('rascunho vale em outra instância do servidor (serverless) e não aceita id adulterado', async () => {
    pedidoRecebido = undefined;
    const r = await (await conectar()).callTool({
      name: 'criar_pedido_rascunho',
      arguments: { itens: [{ slug: 'vela-lavanda', qtd: 2 }] },
    });
    const rascunhoId = textoDe(r).match(/Rascunho (\S+)/)![1];

    const outra = await conectar();
    const adulterado = await outra.callTool({ name: 'confirmar_pedido', arguments: { rascunhoId: rascunhoId.replace('1x2', '1x9') } });
    expect(adulterado.isError).toBe(true);
    expect(pedidoRecebido).toBeUndefined();

    const c = await outra.callTool({ name: 'confirmar_pedido', arguments: { rascunhoId } });
    expect(JSON.parse(textoDe(c)).id).toBe(42);
    expect(pedidoRecebido).toEqual({ itens: [{ produtoId: 1, qtd: 2 }] });
  });

  it('rascunho recusa quantidade acima do estoque', async () => {
    const r = await (await conectar()).callTool({
      name: 'criar_pedido_rascunho',
      arguments: { itens: [{ slug: 'vela-lavanda', qtd: 5 }] },
    });
    expect(r.isError).toBe(true);
    expect(textoDe(r)).toMatch(/Só temos 3/);
  });
});

describe('MCP por HTTP', () => {
  async function subir() {
    const srv = criarServidorHttp({ baseUrl: API }, 'segredo').listen(0, '127.0.0.1');
    await new Promise((ok) => srv.once('listening', ok));
    return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp` };
  }

  it('recusa requisição sem token', async () => {
    const { srv, url } = await subir();
    const r = await fetch(url, { method: 'POST', body: '{}' }).finally(() => srv.close());
    expect(r.status).toBe(401);
  });

  it('com token lista e chama tools', async () => {
    const { srv, url } = await subir();
    const cliente = new Client({ name: 'teste', version: '1.0.0' });
    try {
      await cliente.connect(
        new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer segredo' } } }),
      );
      const r = await cliente.callTool({ name: 'ver_produto', arguments: { slug: 'vela-lavanda' } });
      expect(JSON.parse(textoDe(r)).nome).toBe('Vela de Lavanda');
    } finally {
      await cliente.close();
      srv.close();
    }
  });
});
