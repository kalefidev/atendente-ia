-- RAG das políticas da loja: documentos indexados, trechos com embedding e busca por similaridade.
create extension if not exists vector with schema extensions;

create table public.documentos (
  id bigint generated always as identity primary key,
  arquivo text not null unique,
  hash text not null,
  indexado_em timestamptz not null default now()
);

create table public.chunks (
  id bigint generated always as identity primary key,
  documento_id bigint not null references public.documentos (id) on delete cascade,
  ordem int not null,
  conteudo text not null,
  embedding extensions.vector(768) not null
);

create index chunks_documento_id_idx on public.chunks (documento_id);
create index chunks_embedding_idx on public.chunks using hnsw (embedding extensions.vector_cosine_ops);

-- Só o backend (service role) lê e escreve: RLS ligado e nenhuma policy para anon/authenticated.
alter table public.documentos enable row level security;
alter table public.chunks enable row level security;

-- Trechos mais parecidos com a pergunta (similaridade de cosseno), acima de um mínimo.
create function public.match_chunks (
  query_embedding extensions.vector(768),
  match_count int default 4,
  min_similarity float default 0.5
)
returns table (arquivo text, conteudo text, similaridade float)
language sql
stable
set search_path = ''
as $$
  select d.arquivo, c.conteudo, 1 - (c.embedding operator(extensions.<=>) query_embedding) as similaridade
  from public.chunks c
  join public.documentos d on d.id = c.documento_id
  where 1 - (c.embedding operator(extensions.<=>) query_embedding) >= min_similarity
  order by c.embedding operator(extensions.<=>) query_embedding
  limit match_count;
$$;

revoke execute on function public.match_chunks from public, anon, authenticated;
