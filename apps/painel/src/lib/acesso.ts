import { criarSupabase } from './supabase';

/** Só quem tem papel "atendente" no app_metadata (o admin define; o usuário não consegue mudar). O RLS confere o mesmo. */
export async function exigirAtendente() {
  const supabase = await criarSupabase();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims.app_metadata?.papel !== 'atendente') throw new Error('Acesso só para atendentes.');
  return supabase;
}
