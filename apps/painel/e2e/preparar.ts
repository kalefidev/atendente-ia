import { chromium, type FullConfig } from '@playwright/test';
import pg from 'pg';
import { salvarUsuario } from '../../../db/usuario.ts';

export const EMAIL = 'e2e-painel@atendente.example';

/** Garante o usuário atendente de teste (senha nova a cada execução) e salva a sessão logada. */
export default async function preparar(config: FullConfig) {
  const { BANCO_DONO_URL } = process.env;
  if (!BANCO_DONO_URL) throw new Error('Defina BANCO_DONO_URL no .env');
  const senha = crypto.randomUUID();
  const dono = new pg.Client(BANCO_DONO_URL);
  await dono.connect();
  await salvarUsuario(dono, { email: EMAIL, senha, papel: 'atendente' }).finally(() => dono.end());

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
