import type { ModelMessage, ToolSet } from 'ai';

const EMAIL = /[^\s<>()[\]",;:]+@[^\s<>()[\]",;:]+\.[a-z]{2,}/gi;

/** "sim", "sim, pode", "confirmo", "pode confirmar"... sem "não" junto. */
export function clienteConfirmou(texto: string): boolean {
  // Sem o e-mail: "sim, nao.silva@..." é um sim.
  const t = texto.trim().toLowerCase().replace(EMAIL, ' ');
  return /^(sim|confirmo|pode confirmar|confirmar)\b/.test(t) && !/\bn[ãa]o\b/.test(t);
}

function textoDe(mensagem: ModelMessage): string {
  if (typeof mensagem.content === 'string') return mensagem.content;
  return mensagem.content.map((p) => (p.type === 'text' ? p.text : '')).join(' ');
}

function ultimaFalaDoCliente(mensagens: ModelMessage[]): string {
  const ultima = mensagens.findLast((m) => m.role === 'user');
  return ultima ? textoDe(ultima) : '';
}

/** E-mails que o próprio cliente escreveu (fala do modelo e resultado de tool não contam). */
export function emailsDoCliente(mensagens: ModelMessage[]): Set<string> {
  const falas = mensagens.filter((m) => m.role === 'user').map(textoDe);
  return new Set(falas.flatMap((f) => f.match(EMAIL) ?? []).map((e) => e.toLowerCase()));
}

/**
 * Consultar e gravar pedido só com um e-mail que o cliente digitou: o modelo não adivinha nem
 * aceita "já verificado". Se o e-mail é mesmo o dono do pedido, quem confere é a loja.
 */
export function protegerEmail(tools: ToolSet, mensagens: ModelMessage[]): ToolSet {
  const emails = emailsDoCliente(mensagens);
  const protegidas = { ...tools };
  for (const nome of ['status_pedido', 'confirmar_pedido']) {
    const original = tools[nome];
    const execute = original?.execute;
    if (!execute) continue;
    protegidas[nome] = {
      ...original,
      execute: async (entrada: { email?: unknown }, opcoes: Parameters<typeof execute>[1]) =>
        emails.has(String(entrada.email).trim().toLowerCase())
          ? execute(entrada, opcoes)
          : 'Bloqueado: o cliente não informou esse e-mail. Peça o e-mail usado na compra.',
    } as ToolSet[string];
  }
  return protegidas;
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
