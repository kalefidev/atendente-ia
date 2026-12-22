export type ConfigLoja = {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
  /** Chave que assina o id do rascunho do pedido. */
  segredo?: string;
  /** Conversa que está consultando, para a loja limitar tentativas também por conversa. */
  origem?: string;
};

/** Erro com mensagem pronta para o modelo ler e repassar ao cliente. */
export class ErroLoja extends Error {}

const MENSAGENS: Record<string, string> = {
  ESTOQUE_INSUFICIENTE: 'Estoque insuficiente para um dos itens. Ofereça uma quantidade menor ou outro produto.',
  // Uma mensagem só para número inexistente e e-mail errado: não revela quais pedidos existem.
  PEDIDO_NAO_ENCONTRADO: 'Não encontrei um pedido com esse número e esse e-mail. Peça ao cliente para conferir os dois.',
  MUITAS_TENTATIVAS: 'Muitas tentativas de consulta. Não tente de novo: avise o cliente e chame um atendente humano.',
};

export async function chamarApi(config: ConfigLoja, caminho: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  if (config.token) headers.set('authorization', `Bearer ${config.token}`);
  if (init.body) headers.set('content-type', 'application/json');

  let resposta: Response;
  try {
    resposta = await fetch(config.baseUrl.replace(/\/$/, "") + caminho, {
      ...init,
      headers,
      signal: AbortSignal.timeout(config.timeoutMs ?? 8000),
    });
  } catch (erro) {
    if (erro instanceof DOMException && erro.name === 'TimeoutError')
      throw new ErroLoja('A API da loja demorou demais para responder. Tente de novo em instantes.');
    throw new ErroLoja('A API da loja está fora do ar no momento. Avise o cliente e ofereça chamar um atendente.');
  }

  const corpo = await resposta.json().catch(() => null);
  if (resposta.ok) return corpo;

  const { codigo, mensagem } = (corpo as { erro?: { codigo?: string; mensagem?: string } } | null)?.erro ?? {};
  if (codigo && MENSAGENS[codigo]) throw new ErroLoja(MENSAGENS[codigo]);
  if (resposta.status === 404) throw new ErroLoja(mensagem ?? 'Não encontrado na loja.');
  if (resposta.status === 401 || resposta.status === 403)
    throw new ErroLoja('O atendente não tem permissão para isso na loja. Ofereça chamar um atendente humano.');
  throw new ErroLoja(mensagem ?? `A loja respondeu com erro ${resposta.status}.`);
}
