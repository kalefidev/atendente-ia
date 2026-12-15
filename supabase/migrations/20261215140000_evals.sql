-- Cada execução de `npm run evals`: placar resumido + o resultado completo de cada caso.
create table public.execucoes_eval (
  id bigint generated always as identity primary key,
  criada_em timestamptz not null default now(),
  modelo text not null,
  total_casos int not null,
  deterministicas numeric(5, 2) not null, -- % de checagens determinísticas que passaram
  nota_media numeric(3, 2), -- média do juiz LLM (1 a 5)
  resultado jsonb not null
);

alter table public.execucoes_eval enable row level security;
