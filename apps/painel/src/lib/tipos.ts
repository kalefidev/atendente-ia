export const ESTADOS = ['bot', 'aguardando_humano', 'humano'] as const;
export type Estado = (typeof ESTADOS)[number];

export const ROTULO_ESTADO: Record<Estado, string> = {
  bot: 'Com o agente',
  aguardando_humano: 'Aguardando humano',
  humano: 'Com atendente',
};

export type Conversa = {
  id: string;
  canal: string;
  /** 4 últimos dígitos do telefone; o visitante não recebe. */
  contato_final: string | null;
  estado: Estado;
  atualizada_em: Date | string;
};

export const nomeContato = (c: Pick<Conversa, 'id' | 'contato_final'>) =>
  c.contato_final ? `final ${c.contato_final}` : `cliente ${c.id.slice(0, 4)}`;

export type Mensagem = {
  id: number;
  autor: 'cliente' | 'agente' | 'humano';
  texto: string;
  criada_em: Date | string;
  /** Tools que o agente chamou para chegar nesta resposta. */
  tools?: string[];
};

/** Mensagens de uma conversa, com o papel de quem está logado. Os passos do modelo não saem do banco, só os nomes das tools. */
export const SQL_MENSAGENS =
  'select id::int, autor, texto, tools, criada_em from mensagens where conversa_id = $1 order by mensagens.id limit 200';

export type CasoEval = {
  id: string;
  categoria: string;
  pergunta: string;
  resposta: string;
  checagens: { nome: string; passou: boolean }[];
  nota: number | null;
  justificativa: string;
  erro?: string;
};

export type ExecucaoEval = {
  criada_em: Date | string;
  modelo: string;
  total_casos: number;
  deterministicas: number | string; // numeric chega como texto
  nota_media: number | string | null;
  resultado: { casos: CasoEval[] };
};

export const dataHora = (data: Date | string) =>
  new Date(data).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
