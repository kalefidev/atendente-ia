import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { chamarApi, ErroLoja, type ConfigLoja } from './api.ts';

// Contrato da API do loja-pedidos (P5): preços em centavos, ids numéricos.
type Produto = { id: number; nome: string; slug: string; precoCentavos: number; estoque: number };
type Rascunho = { itens: { produtoId: number; qtd: number }[]; resumo: string };

// Rascunhos ficam no processo: confirmar_pedido só aceita um id que veio de criar_pedido_rascunho.
const rascunhos = new Map<string, Rascunho>();

const reais = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const texto = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });
const json = (dado: unknown) => texto(JSON.stringify(dado));

async function seguro(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroLoja) return { ...texto(erro.message), isError: true };
    throw erro;
  }
}

export function criarServidor(config: ConfigLoja): McpServer {
  const servidor = new McpServer({ name: 'mcp-loja', version: '1.0.0' });
  const api = (caminho: string, init?: RequestInit) => chamarApi(config, caminho, init);

  servidor.registerTool(
    'buscar_produtos',
    {
      description: 'Busca produtos do catálogo da loja por texto (nome e descrição). Preços em centavos (precoCentavos).',
      inputSchema: {
        busca: z.string().max(100).optional().describe('Texto a procurar, ex.: "lavanda"'),
        pagina: z.number().int().min(1).optional(),
        ordem: z.enum(['nome', 'preco', '-preco', 'recentes']).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ busca, pagina, ordem }) =>
      seguro(async () => {
        const q = new URLSearchParams();
        if (busca) q.set('busca', busca);
        if (pagina) q.set('pagina', String(pagina));
        if (ordem) q.set('ordem', ordem);
        return json(await api(`/produtos?${q}`));
      }),
  );

  servidor.registerTool(
    'ver_produto',
    {
      description: 'Detalhes de um produto pelo slug (preço em centavos e estoque).',
      inputSchema: { slug: z.string().min(1) },
      annotations: { readOnlyHint: true },
    },
    ({ slug }) => seguro(async () => json(await api(`/produtos/${encodeURIComponent(slug)}`))),
  );

  servidor.registerTool(
    'status_pedido',
    {
      description: 'Consulta o status de um pedido pelo número (ex.: 7). Valores em centavos.',
      inputSchema: { pedidoId: z.number().int().positive() },
      annotations: { readOnlyHint: true },
    },
    ({ pedidoId }) => seguro(async () => json(await api(`/pedidos/${pedidoId}`))),
  );

  servidor.registerTool(
    'criar_pedido_rascunho',
    {
      description:
        'Monta um RASCUNHO de pedido (não grava nada) e devolve o resumo com total. ' +
        'Mostre o resumo ao cliente e peça que responda "sim" para confirmar.',
      inputSchema: {
        itens: z.array(z.object({ slug: z.string().min(1), qtd: z.number().int().min(1).max(20) })).min(1),
      },
    },
    ({ itens }) =>
      seguro(async () => {
        const linhas: string[] = [];
        const rascunho: Rascunho = { itens: [], resumo: '' };
        let total = 0;
        for (const { slug, qtd } of itens) {
          const p = (await api(`/produtos/${encodeURIComponent(slug)}`)) as Produto;
          if (p.estoque < qtd) throw new ErroLoja(`Só temos ${p.estoque} unidade(s) de ${p.nome}.`);
          // A API recusa o mesmo produto repetido: soma na linha que já existe.
          const repetido = rascunho.itens.find((i) => i.produtoId === p.id);
          if (repetido) repetido.qtd += qtd;
          else rascunho.itens.push({ produtoId: p.id, qtd });
          total += p.precoCentavos * qtd;
          linhas.push(`- ${qtd}x ${p.nome} (${reais(p.precoCentavos)} cada)`);
        }
        rascunho.resumo = `${linhas.join('\n')}\nTotal: ${reais(total)}`;
        const rascunhoId = randomUUID();
        rascunhos.set(rascunhoId, rascunho);
        return texto(
          `Rascunho ${rascunhoId} (ainda NÃO é um pedido):\n${rascunho.resumo}\n` +
            'Peça ao cliente para responder "sim" para confirmar.',
        );
      }),
  );

  servidor.registerTool(
    'confirmar_pedido',
    {
      description: 'Grava o pedido de um rascunho. Só use depois de o cliente responder "sim" ao resumo.',
      inputSchema: { rascunhoId: z.string().min(1) },
    },
    ({ rascunhoId }) =>
      seguro(async () => {
        const rascunho = rascunhos.get(rascunhoId);
        if (!rascunho) throw new ErroLoja('Rascunho não encontrado. Monte o pedido de novo com criar_pedido_rascunho.');
        const pedido = await api('/pedidos', { method: 'POST', body: JSON.stringify({ itens: rascunho.itens }) });
        rascunhos.delete(rascunhoId);
        return json(pedido);
      }),
  );

  return servidor;
}

export function configDoAmbiente(env = process.env): ConfigLoja {
  return { baseUrl: env.LOJA_API_URL ?? 'http://localhost:3000', token: env.LOJA_API_TOKEN || undefined };
}
