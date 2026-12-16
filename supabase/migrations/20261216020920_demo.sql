-- Login de visitante (projeto de demonstração): papel "demo" no app_metadata lê conversas, mensagens e evals,
-- mas não muda nada (update e insert continuam só para "atendente").

alter policy "atendente lê conversas" on public.conversas
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') in ('atendente', 'demo'));

alter policy "atendente lê mensagens" on public.mensagens
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') in ('atendente', 'demo'));

alter policy "atendente lê os evals" on public.execucoes_eval
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') in ('atendente', 'demo'));
