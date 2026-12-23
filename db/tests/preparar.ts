import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { definirSenha, migrar } from '../migrar.ts';

/** Antes dos testes: migrations no banco de BANCO_TESTE_URL (superusuário, com pgvector) e uma URL para cada papel de login. */
export default async function preparar() {
  const { BANCO_TESTE_URL } = process.env;
  if (!BANCO_TESTE_URL) return;
  const dono = new pg.Client(BANCO_TESTE_URL);
  await dono.connect();
  try {
    await migrar(dono);
    for (const [variavel, papel] of [['TESTE_AGENTE_URL', 'atendente_agente'], ['TESTE_PAINEL_URL', 'atendente_painel']]) {
      const url = new URL(BANCO_TESTE_URL);
      url.username = papel;
      url.password = randomBytes(24).toString('base64url');
      await definirSenha(dono, url.href);
      process.env[variavel] = url.href;
    }
  } finally {
    await dono.end();
  }
}
