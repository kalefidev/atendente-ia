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
  contato_final: string;
  estado: Estado;
  atualizada_em: string;
};

export type Mensagem = {
  id: number;
  autor: 'cliente' | 'agente' | 'humano';
  texto: string;
  criada_em: string;
};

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
  id: number;
  criada_em: string;
  modelo: string;
  total_casos: number;
  deterministicas: number;
  nota_media: number | null;
  resultado: { casos: CasoEval[] };
};

export const dataHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
