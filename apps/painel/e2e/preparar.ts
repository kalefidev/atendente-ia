import { chromium, type FullConfig } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

export const EMAIL = 'e2e-painel@atendente.example';

/** Garante o usuário atendente de teste (senha nova a cada execução) e salva a sessão logada. */
export default async function preparar(config: FullConfig) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: chave } = process.env;
  if (!url || !chave) throw new Error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env');
  const admin = createClient(url, chave, { auth: { persistSession: false } });
  const senha = crypto.randomUUID();
  const dados = { password: senha, email_confirm: true, app_metadata: { papel: 'atendente' } };
  const { data } = await admin.auth.admin.listUsers();
  const existente = data.users.find((u) => u.email === EMAIL);
  const r = existente ? await admin.auth.admin.updateUserById(existente.id, dados) : await admin.auth.admin.createUser({ email: EMAIL, ...dados });
  if (r.error) throw r.error;

  const navegador = await chromium.launch();
  const pagina = await navegador.newPage({ baseURL: config.projects[0].use.baseURL });
  await pagina.goto('/login');
  await pagina.getByLabel('E-mail').fill(EMAIL);
  await pagina.getByLabel('Senha').fill(senha);
  await pagina.getByRole('button', { name: 'Entrar', exact: true }).click();
  await pagina.waitForURL('**/conversas');
  await pagina.context().storageState({ path: 'e2e/.auth/sessao.json' });
  await navegador.close();
}
