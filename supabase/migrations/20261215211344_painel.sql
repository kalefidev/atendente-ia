-- Painel de atendimento: usuários logados (role authenticated) com papel "atendente" no app_metadata.
-- app_metadata só muda pelo admin (service role), então o próprio usuário não consegue se promover.
-- Sem policy para anon: quem não entrou não vê nada. O backend (service role) continua ignorando o RLS.

create policy "atendente lê conversas" on public.conversas
  for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') = 'atendente');

create policy "atendente muda o estado da conversa" on public.conversas
  for update to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') = 'atendente')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'papel') = 'atendente');

-- Pelo painel só dá para mudar estado e atualizada_em (nunca canal, hash ou contato).
revoke update on public.conversas from authenticated;
grant update (estado, atualizada_em) on public.conversas to authenticated;

create policy "atendente lê mensagens" on public.mensagens
  for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') = 'atendente');

create policy "atendente escreve como humano" on public.mensagens
  for insert to authenticated
  with check ((select auth.jwt() -> 'app_metadata' ->> 'papel') = 'atendente' and autor = 'humano');

create policy "atendente lê os evals" on public.execucoes_eval
  for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'papel') = 'atendente');

create index conversas_estado_atualizada_idx on public.conversas (estado, atualizada_em desc);
