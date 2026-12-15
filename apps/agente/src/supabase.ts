import { createClient } from '@supabase/supabase-js';

/** Cliente do backend (service role): ignora RLS, nunca vai para o navegador. */
export function criarSupabase(env = process.env) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: chave } = env;
  if (!url || !chave) throw new Error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env');
  return createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type Supabase = ReturnType<typeof criarSupabase>;
