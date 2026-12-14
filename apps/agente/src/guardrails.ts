import type { ModelMessage, ToolSet } from 'ai';

/** "sim", "sim, pode", "confirmo", "pode confirmar"... sem "não" junto. */
export function clienteConfirmou(texto: string): boolean {
  const t = texto.trim().toLowerCase();
  return /^(sim|confirmo|pode confirmar|confirmar)\b/.test(t) && !/\bn[ãa]o\b/.test(t);
}

function ultimaFalaDoCliente(mensagens: ModelMessage[]): string {
  const ultima = mensagens.findLast((m) => m.role === 'user');
  if (!ultima) return '';
  if (typeof ultima.content === 'string') return ultima.content;
  return ultima.content.map((p) => (p.type === 'text' ? p.text : '')).join(' ');
}

/** O modelo só consegue confirmar pedido se a última fala do cliente for um "sim". */
export function protegerConfirmacao(tools: ToolSet, mensagens: ModelMessage[]): ToolSet {
  const confirmar = tools.confirmar_pedido;
  if (!confirmar?.execute || clienteConfirmou(ultimaFalaDoCliente(mensagens))) return tools;
  return {
    ...tools,
    confirmar_pedido: {
      ...confirmar,
      execute: async () =>
        'Bloqueado: o cliente ainda não respondeu "sim" ao resumo. Mostre o resumo do rascunho e peça a confirmação.',
    },
  };
}
