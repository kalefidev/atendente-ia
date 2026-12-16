import { criarSupabase } from './supabase';

/** Papel no app_metadata (o admin define; o usuário não consegue mudar): "atendente" ou "demo" (visitante, só leitura). */
export async function papel(): Promise<string | undefined> {
  const { data } = await (await criarSupabase()).auth.getClaims();
  return data?.claims.app_metadata?.papel;
}

/** Só quem tem papel "atendente" muda alguma coisa. O RLS confere o mesmo. */
export async function exigirAtendente() {
  const supabase = await criarSupabase();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims.app_metadata?.papel !== 'atendente') throw new Error('Acesso só para atendentes.');
  return supabase;
}
