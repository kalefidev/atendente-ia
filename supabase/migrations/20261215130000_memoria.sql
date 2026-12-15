-- Memória do atendimento: uma conversa por contato e canal, com as mensagens em ordem.
create table public.conversas (
  id uuid primary key default gen_random_uuid(),
  canal text not null,
  -- Telefone nunca em texto aberto: HMAC do número + só os 4 últimos dígitos para o painel.
  contato_hash text not null,
  contato_final text not null,
  estado text not null default 'bot' check (estado in ('bot', 'aguardando_humano', 'humano')),
  criada_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now(),
  unique (canal, contato_hash)
);

create table public.mensagens (
  id bigint generated always as identity primary key,
  conversa_id uuid not null references public.conversas (id) on delete cascade,
  -- Id da mensagem no canal (ex.: WhatsApp): o mesmo webhook entregue duas vezes não é processado de novo.
  id_externo text,
  autor text not null check (autor in ('cliente', 'agente', 'humano')),
  texto text not null,
  -- Passos do modelo (chamadas e resultados de tools) para o agente lembrar, ex.: o id do rascunho do pedido.
  passos jsonb,
  criada_em timestamptz not null default now(),
  unique (conversa_id, id_externo)
);

create index mensagens_conversa_id_idx on public.mensagens (conversa_id, id desc);

alter table public.conversas enable row level security;
alter table public.mensagens enable row level security;
