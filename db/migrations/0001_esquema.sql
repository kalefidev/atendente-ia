-- Esquema completo em Postgres puro (18 + pgvector). Aplicado pelo dono do banco com `npm run banco`.
create extension if not exists vector;

-- ---------------------------------------------------------------------------------------------
-- Papéis: quem conecta não é o dono e não ignora RLS.
--   atendente_agente  webhook, RAG e evals
--   atendente_painel  painel; sozinho só enxerga as tabelas de login. Para ler dados precisa assumir, a cada
--                     transação, o papel do usuário logado:
--     painel_atendente  lê, muda o estado da conversa e escreve como humano
--     painel_demo       visitante: só lê o schema "demo", com e-mail e telefone mascarados
-- Papel é do servidor, não do banco: por isso o "se não existir". As senhas vêm do .env (db/migrar.ts).
do $$
begin
  if not exists (select from pg_roles where rolname = 'atendente_agente') then create role atendente_agente login; end if;
  if not exists (select from pg_roles where rolname = 'atendente_painel') then create role atendente_painel login; end if;
  if not exists (select from pg_roles where rolname = 'painel_atendente') then create role painel_atendente nologin; end if;
  if not exists (select from pg_roles where rolname = 'painel_demo') then create role painel_demo nologin; end if;
end $$;
grant painel_atendente, painel_demo to atendente_painel with inherit false, set true;

-- ---------------------------------------------------------------------------------------------
-- RAG das políticas da loja: documentos indexados, trechos com embedding e busca por similaridade.
create table documentos (
  id bigint generated always as identity primary key,
  arquivo text not null unique,
  hash text not null,
  indexado_em timestamptz not null default now()
);

create table chunks (
  id bigint generated always as identity primary key,
  documento_id bigint not null references documentos (id) on delete cascade,
  ordem int not null,
  conteudo text not null,
  embedding vector(768) not null
);

create index chunks_documento_id_idx on chunks (documento_id);
create index chunks_embedding_idx on chunks using hnsw (embedding vector_cosine_ops);

-- Trechos mais parecidos com a pergunta (similaridade de cosseno), acima de um mínimo.
create function match_chunks (query_embedding vector(768), match_count int default 4, min_similarity float default 0.5)
returns table (arquivo text, conteudo text, similaridade float)
language sql stable set search_path = ''
as $$
  select d.arquivo, c.conteudo, 1 - (c.embedding operator(public.<=>) query_embedding) as similaridade
  from public.chunks c
  join public.documentos d on d.id = c.documento_id
  where 1 - (c.embedding operator(public.<=>) query_embedding) >= min_similarity
  order by c.embedding operator(public.<=>) query_embedding
  limit match_count;
$$;
revoke execute on function match_chunks from public;

-- ---------------------------------------------------------------------------------------------
-- Memória do atendimento: uma conversa por contato e canal, com as mensagens em ordem.
create table conversas (
  id uuid primary key default gen_random_uuid(),
  canal text not null,
  -- Telefone nunca em texto aberto: HMAC do número + só os 4 últimos dígitos para o painel.
  contato_hash text not null,
  contato_final text not null,
  -- Para o atendente responder pelo WhatsApp: AES-256-GCM, chave derivada de CONTATO_SEGREDO.
  contato_cifrado text,
  estado text not null default 'bot' check (estado in ('bot', 'aguardando_humano', 'humano')),
  criada_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now(),
  unique (canal, contato_hash)
);
create index conversas_estado_atualizada_idx on conversas (estado, atualizada_em desc);

create table mensagens (
  id bigint generated always as identity primary key,
  conversa_id uuid not null references conversas (id) on delete cascade,
  -- Id da mensagem no canal (ex.: WhatsApp): o mesmo webhook entregue duas vezes não é processado de novo.
  id_externo text,
  autor text not null check (autor in ('cliente', 'agente', 'humano')),
  texto text not null,
  -- Passos do modelo (chamadas e resultados de tools) para o agente lembrar, ex.: o id do rascunho do pedido.
  passos jsonb,
  -- Só os nomes das tools chamadas: é o que o painel mostra. Os passos têm dado de cliente e não saem daqui.
  tools jsonb generated always as (
    jsonb_path_query_array(coalesce(passos, '[]'), '$[*] ? (@.role == "assistant").content[*] ? (@.type == "tool-call").toolName')
  ) stored,
  criada_em timestamptz not null default now(),
  unique (conversa_id, id_externo)
);
create index mensagens_conversa_id_idx on mensagens (conversa_id, id desc);

-- Pedidos que o agente gravou na loja: o "CRM" mínimo.
create table pedidos_confirmados (
  id bigint generated always as identity primary key,
  pedido_id int not null unique, -- id do pedido na API da loja (repetir a mesma confirmação não duplica)
  conversa_id uuid references conversas (id) on delete set null,
  total_centavos int not null,
  contato_final text not null, -- só os 4 últimos dígitos, como em conversas
  criado_em timestamptz not null default now()
);
create index pedidos_confirmados_conversa_id_idx on pedidos_confirmados (conversa_id);

-- Cada execução de `npm run evals`: placar resumido + o resultado completo de cada caso.
create table execucoes_eval (
  id bigint generated always as identity primary key,
  criada_em timestamptz not null default now(),
  modelo text not null,
  total_casos int not null,
  deterministicas numeric(5, 2) not null, -- % de checagens determinísticas que passaram
  nota_media numeric(3, 2), -- média do juiz LLM (1 a 5)
  resultado jsonb not null
);

-- ---------------------------------------------------------------------------------------------
-- Login do painel (Better Auth): formato gerado pela própria biblioteca, com nomes em português.
-- Usuário e papel só o dono do banco cria e muda (`npm run usuario`): a aplicação não tem permissão.
create table usuarios (
  id text primary key,
  name text not null,
  email text not null unique,
  "emailVerified" boolean not null,
  image text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  papel text not null check (papel in ('atendente', 'demo'))
);
create table sessoes (
  id text primary key,
  "expiresAt" timestamptz not null,
  token text not null unique,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null,
  "ipAddress" text,
  "userAgent" text,
  "userId" text not null references usuarios (id) on delete cascade
);
create index "sessoes_userId_idx" on sessoes ("userId");
create table contas (
  id text primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" text not null references usuarios (id) on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text, -- hash scrypt feito pela biblioteca
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null
);
create index "contas_userId_idx" on contas ("userId");
create table verificacoes (
  id text primary key,
  identifier text not null,
  value text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index verificacoes_identifier_idx on verificacoes (identifier);
create table limites_login (
  id text primary key,
  key text not null unique,
  count integer not null,
  "lastRequest" bigint not null
);

-- ---------------------------------------------------------------------------------------------
-- O que o visitante vê: visões com os mesmos nomes das tabelas, sem telefone e com e-mail e número mascarados.
-- A máscara fica no banco para valer em qualquer página, ação ou payload, não só na tela.
create function mascarar_contato (texto text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select regexp_replace(
    regexp_replace(texto, '[^\s<>()\[\]",;:]+\s?@\s?[^\s<>()\[\]",;:]+', '[e-mail oculto]', 'g'),
    '\+?\(?\d[\d \u00A0().-]{6,}\d', '[número oculto]', 'g'
  );
$$;

create schema demo;

create view demo.conversas as
  select id, canal, null::text as contato_final, estado, atualizada_em from public.conversas;

create view demo.mensagens as
  select id, conversa_id, autor, public.mascarar_contato(texto) as texto, tools, criada_em from public.mensagens;

create view demo.execucoes_eval as
  select e.id, e.criada_em, e.modelo, e.total_casos, e.deterministicas, e.nota_media,
    jsonb_build_object('casos', (
      select coalesce(jsonb_agg(c || jsonb_strip_nulls(jsonb_build_object(
        'pergunta', public.mascarar_contato(c ->> 'pergunta'),
        'resposta', public.mascarar_contato(c ->> 'resposta'),
        'justificativa', public.mascarar_contato(c ->> 'justificativa'),
        'erro', public.mascarar_contato(c ->> 'erro')
      ))), '[]')
      from jsonb_array_elements(e.resultado -> 'casos') c
    )) as resultado
  from public.execucoes_eval e;

-- ---------------------------------------------------------------------------------------------
-- Permissões (o mínimo de cada papel) e RLS em todas as tabelas: sem policy, nenhuma linha aparece.
grant select on documentos, chunks to atendente_agente;
grant execute on function match_chunks to atendente_agente;
grant select (id, canal, contato_hash, contato_final, estado, atualizada_em),
  insert (canal, contato_hash, contato_final, contato_cifrado),
  update (estado, atualizada_em) on conversas to atendente_agente;
grant select (id, conversa_id, autor, texto, passos),
  insert (conversa_id, autor, texto, id_externo, passos) on mensagens to atendente_agente;
grant insert on pedidos_confirmados, execucoes_eval to atendente_agente;

grant select (id, canal, contato_final, contato_cifrado, estado, atualizada_em),
  update (estado, atualizada_em) on conversas to painel_atendente;
grant select (id, conversa_id, autor, texto, tools, criada_em),
  insert (conversa_id, autor, texto) on mensagens to painel_atendente;
grant select on execucoes_eval to painel_atendente;

grant usage on schema demo to painel_demo;
grant select on all tables in schema demo to painel_demo;

grant select on usuarios, contas to atendente_painel;
grant select, insert, delete on sessoes to atendente_painel;
grant select, insert, update, delete on limites_login to atendente_painel;

alter table documentos enable row level security;
alter table chunks enable row level security;
alter table conversas enable row level security;
alter table mensagens enable row level security;
alter table pedidos_confirmados enable row level security;
alter table execucoes_eval enable row level security;
alter table usuarios enable row level security;
alter table contas enable row level security;
alter table sessoes enable row level security;
alter table verificacoes enable row level security;
alter table limites_login enable row level security;

create policy agente on documentos for select to atendente_agente using (true);
create policy agente on chunks for select to atendente_agente using (true);
create policy agente on conversas to atendente_agente using (true) with check (true);
create policy agente_le on mensagens for select to atendente_agente using (true);
-- O agente nunca escreve como humano, e o painel só escreve como humano.
create policy agente_escreve on mensagens for insert to atendente_agente with check (autor in ('cliente', 'agente'));
create policy agente on pedidos_confirmados for insert to atendente_agente with check (true);
create policy agente on execucoes_eval for insert to atendente_agente with check (true);

create policy atendente_le on conversas for select to painel_atendente using (true);
create policy atendente_muda_estado on conversas for update to painel_atendente using (true) with check (true);
create policy atendente_le on mensagens for select to painel_atendente using (true);
create policy atendente_escreve on mensagens for insert to painel_atendente with check (autor = 'humano');
create policy atendente_le on execucoes_eval for select to painel_atendente using (true);

create policy login on usuarios for select to atendente_painel using (true);
create policy login on contas for select to atendente_painel using (true);
create policy login on sessoes to atendente_painel using (true) with check (true);
create policy login on limites_login to atendente_painel using (true) with check (true);
