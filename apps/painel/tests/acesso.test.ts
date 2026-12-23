import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { salvarUsuario } from '../../../db/usuario.ts';

const { BANCO_TESTE_URL, TESTE_PAINEL_URL } = process.env;
const ENDERECO = 'http://localhost:3001';

// O Next entrega os cabeçalhos da requisição por aqui; no teste, quem define é cada caso.
let cookie = '';
vi.mock('next/headers', () => ({
  headers: async () => new Headers(cookie ? { cookie } : {}),
  cookies: async () => ({ set: () => {} }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

describe.skipIf(!BANCO_TESTE_URL)('login e acesso do painel', () => {
  const dono = new pg.Client(BANCO_TESTE_URL);
  const usuario = (papel: string) => ({ papel, email: `${papel}-${randomUUID()}@painel.example`, senha: randomUUID() });
  const [atendente, demo] = [usuario('atendente'), usuario('demo')];
  let lib: typeof import('../src/lib/auth') & typeof import('../src/lib/acesso') & { acoes: typeof import('../src/app/acoes') };

  const entrar = (email: string, senha: string, ip = randomIp(), origem = ENDERECO) =>
    lib.auth.handler(
      new Request(`${ENDERECO}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: origem, 'x-forwarded-for': ip },
        body: JSON.stringify({ email, password: senha }),
      }),
    );
  const cookieDe = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const randomIp = () => `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 250) + 1).join('.')}`;

  beforeAll(async () => {
    Object.assign(process.env, { PAINEL_DATABASE_URL: TESTE_PAINEL_URL, BETTER_AUTH_SECRET: randomUUID() + randomUUID(), BETTER_AUTH_URL: ENDERECO });
    await dono.connect();
    for (const u of [atendente, demo]) await salvarUsuario(dono, u);
    lib = { ...(await import('../src/lib/auth')), ...(await import('../src/lib/acesso')), acoes: await import('../src/app/acoes') };
  });
  afterAll(async () => {
    await dono.query("delete from usuarios where email like '%@painel.example'");
    await dono.query('delete from limites_login');
    await dono.end();
    await lib.banco.end();
  });

  it('entra com a senha certa e recebe o papel gravado no banco', async () => {
    const r = await entrar(atendente.email, atendente.senha);
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    cookie = cookieDe(r);
    expect(await lib.papel()).toBe('atendente');
  });

  it('recusa senha errada, cadastro pela API e cookie adulterado', async () => {
    expect((await entrar(atendente.email, 'senha-errada-123')).status).toBe(401);
    await expect(
      lib.auth.api.signUpEmail({ body: { email: 'x@painel.example', password: 'senha-qualquer-1', name: 'x', papel: 'atendente' } as never }),
    ).rejects.toThrow();
    cookie = cookieDe(await entrar(atendente.email, atendente.senha)).replace(/=(.{10})/, '=aaaaaaaaaa');
    expect(await lib.papel()).toBeUndefined();
  });

  it('trava depois de 5 tentativas por minuto do mesmo IP', async () => {
    const ip = randomIp();
    for (let i = 0; i < 5; i++) expect((await entrar(atendente.email, 'senha-errada-123', ip)).status).toBe(401);
    expect((await entrar(atendente.email, atendente.senha, ip)).status).toBe(429);
  });

  it('trocar o papel ou a senha derruba a sessão aberta', async () => {
    const u = usuario('atendente');
    await salvarUsuario(dono, u);
    cookie = cookieDe(await entrar(u.email, u.senha));
    expect(await lib.papel()).toBe('atendente');
    await salvarUsuario(dono, { ...u, papel: 'demo' });
    expect(await lib.papel()).toBeUndefined();
  });

  it('nenhuma ação do servidor funciona para o visitante nem para quem não entrou', async () => {
    // Pega todo export de acoes.ts: ação nova sem exigirAtendente quebra este teste.
    const { entrarComoVisitante, sair, ...restritas } = lib.acoes;
    expect([entrarComoVisitante, sair].every(Boolean)).toBe(true);
    expect(Object.keys(restritas).sort()).toEqual(['enviarComoHumano', 'falarNoSimulador', 'lerMensagens', 'mudarEstado']);
    for (const c of ['', cookieDe(await entrar(demo.email, demo.senha))]) {
      cookie = c;
      expect(await lib.papel()).toBe(c ? 'demo' : undefined);
      for (const [nome, acao] of Object.entries(restritas))
        await expect((acao as (...a: string[]) => Promise<unknown>)(randomUUID(), 'humano'), nome).rejects.toThrow('Acesso só para atendentes.');
    }
  });

  it('página sem sessão volta para o login, sem consultar', async () => {
    cookie = '';
    await expect(lib.consultar(async () => expect.unreachable())).rejects.toMatchObject({ digest: expect.stringContaining('/login') });
  });
});
