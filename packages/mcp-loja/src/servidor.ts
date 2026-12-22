import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { chamarApi, ErroLoja, type ConfigLoja } from './api.ts';

// Contrato da API do loja-pedidos (P5): preços em centavos, ids numéricos.
type Produto = { id: number; nome: string; slug: string; precoCentavos: number; estoque: number };
type Item = { produtoId: number; qtd: number };

// O id do rascunho carrega os itens e uma assinatura (HMAC): confirmar_pedido só aceita um id que veio de
// criar_pedido_rascunho, sem guardar nada no processo (no serverless cada chamada pode cair numa instância).
const segredoDoProcesso = randomBytes(32).toString('hex');
const confirmados = new Set<string>();

const assinar = (corpo: string, segredo: string) => createHmac('sha256', segredo).update(corpo).digest('base64url').slice(0, 22);

function idDoRascunho(itens: Item[], segredo: string): string {
  const corpo = `${itens.map((i) => `${i.produtoId}x${i.qtd}`).join('-')}.${randomBytes(6).toString('base64url')}`;
  return `${corpo}.${assinar(corpo, segredo)}`;
}

function itensDoRascunho(id: string, segredo: string): Item[] | null {
  const [itens, nonce, assinatura = ''] = id.split('.');
  const esperada = assinar(`${itens}.${nonce}`, segredo);
  if (assinatura.length !== esperada.length || !timingSafeEqual(Buffer.from(assinatura), Buffer.from(esperada))) return null;
  return itens.split('-').map((i) => {
    const [produtoId, qtd] = i.split('x').map(Number);
    return { produtoId, qtd };
  });
}

const email = z.string().min(3).max(120).describe('E-mail da compra, exatamente como o cliente escreveu');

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
  const segredo = config.segredo || segredoDoProcesso;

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
      description:
        'Consulta o status de um pedido. Exige o número E o e-mail da compra, informados pelo cliente. Valores em centavos.',
      inputSchema: { pedidoId: z.number().int().positive(), email },
      annotations: { readOnlyHint: true },
    },
    ({ pedidoId, email }) =>
      seguro(async () => {
        const body = JSON.stringify({ pedidoId, email, origem: config.origem });
        return json(await api('/atendimento/pedidos/consulta', { method: 'POST', body }));
      }),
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
        const rascunho: Item[] = [];
        let total = 0;
        for (const { slug, qtd } of itens) {
          const p = (await api(`/produtos/${encodeURIComponent(slug)}`)) as Produto;
          if (p.estoque < qtd) throw new ErroLoja(`Só temos ${p.estoque} unidade(s) de ${p.nome}.`);
          // A API recusa o mesmo produto repetido: soma na linha que já existe.
          const repetido = rascunho.find((i) => i.produtoId === p.id);
          if (repetido) repetido.qtd += qtd;
          else rascunho.push({ produtoId: p.id, qtd });
          total += p.precoCentavos * qtd;
          linhas.push(`- ${qtd}x ${p.nome} (${reais(p.precoCentavos)} cada)`);
        }
        return texto(
          `Rascunho ${idDoRascunho(rascunho, segredo)} (ainda NÃO é um pedido):\n${linhas.join('\n')}\nTotal: ${reais(total)}\n` +
            'Peça ao cliente para responder "sim" para confirmar.',
        );
      }),
  );

  servidor.registerTool(
    'confirmar_pedido',
    {
      description: 'Grava o pedido de um rascunho. Só use depois de o cliente responder "sim" ao resumo.',
      inputSchema: { rascunhoId: z.string().min(1), email },
    },
    ({ rascunhoId, email }) =>
      seguro(async () => {
        const itens = itensDoRascunho(rascunhoId, segredo);
        if (!itens) throw new ErroLoja('Rascunho não encontrado. Monte o pedido de novo com criar_pedido_rascunho.');
        if (confirmados.has(rascunhoId)) throw new ErroLoja('Este rascunho já virou pedido.');
        // A chave faz a loja devolver o mesmo pedido se a confirmação se repetir em outra instância.
        const body = JSON.stringify({ email, itens, chave: rascunhoId });
        const pedido = await api('/atendimento/pedidos', { method: 'POST', body });
        confirmados.add(rascunhoId);
        return json(pedido);
      }),
  );

  return servidor;
}

export function configDoAmbiente(env = process.env): ConfigLoja {
  return {
    baseUrl: env.LOJA_API_URL ?? 'http://localhost:3000',
    token: env.LOJA_API_TOKEN || undefined,
    // Mesma chave em todas as instâncias para um rascunho valer em qualquer uma (sem ela, vale só neste processo).
    segredo: env.MCP_TOKEN,
  };
}
