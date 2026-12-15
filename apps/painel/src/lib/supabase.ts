import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

/** Cliente do Supabase com a sessão do atendente (cookies): tudo passa pelo RLS. */
export async function criarSupabase() {
  const loja = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => loja.getAll(),
      setAll(novos) {
        try {
          novos.forEach(({ name, value, options }) => loja.set(name, value, options));
        } catch {
          // Server Component não grava cookie; o proxy renova a sessão a cada requisição.
        }
      },
    },
  });
}
