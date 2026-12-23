import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPapel, type Papel } from '../../apps/painel/src/lib/papeis.ts';

const { BANCO_TESTE_URL, TESTE_AGENTE_URL, TESTE_PAINEL_URL } = process.env;
const NEGADO = { code: '42501' }; // insufficient_privilege: vale para permissão e para policy de RLS

const EMAIL = 'maria.souza@cliente.example';
const TELEFONE = '(19) 99876-5432';

describe.skipIf(!BANCO_TESTE_URL)('o que cada papel do banco consegue fazer', () => {
  const dono = new pg.Pool({ connectionString: BANCO_TESTE_URL });
  const agente = new pg.Pool({ connectionString: TESTE_AGENTE_URL });
  const painel = new pg.Pool({ connectionString: TESTE_PAINEL_URL, max: 1 });
  const id = randomUUID();
  const como = (papel: Papel, sql: string, valores: unknown[] = []) => comPapel(painel, papel, (db) => db.query(sql, valores));

  beforeAll(async () => {
    await dono.query(
      `insert into conversas (id, canal, contato_hash, contato_final, contato_cifrado) values ($1, 'papeis', $2, '5432', 'cifrado')`,
      [id, randomUUID()],
    );
    const passos = [
      { role: 'assistant', content: [{ type: 'tool-call', toolName: 'status_pedido', input: { email: EMAIL } }] },
      { role: 'tool', content: [{ type: 'tool-result', toolName: 'status_pedido' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }, { type: 'tool-call', toolName: 'consultar_politicas' }] },
      { role: 'assistant', content: 'só texto' },
    ];
    await dono.query(`insert into mensagens (conversa_id, autor, texto, passos) values ($1, 'cliente', $2, null), ($1, 'agente', $3, $4)`, [
      id,
      `meu e-mail é ${EMAIL} e o número é ${TELEFONE}`,
      'Achei o pedido 1: total R$ 119,90, até 5 dias úteis.',
      JSON.stringify(passos),
    ]);
  });
  afterAll(async () => {
    await dono.query("delete from conversas where canal = 'papeis'");
    await Promise.all([dono.end(), agente.end(), painel.end()]);
  });

  it('toda tabela tem RLS, e nenhum papel da aplicação é dono, superusuário ou ignora RLS', async () => {
    const semRls = await dono.query(
      "select relname from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and not relrowsecurity",
    );
    expect(semRls.rows).toEqual([]);
    const { rows } = await dono.query(
      `select rolname from pg_roles where rolname ~ '^(atendente_(agente|painel)|painel_)'
       and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb) order by 1`,
    );
    expect(rows.map((r) => r.rolname)).toEqual(['atendente_agente', 'atendente_painel', 'painel_atendente', 'painel_demo']);
  });

  it('o login do painel, sem assumir o papel do usuário, não lê conversa nem mexe em usuário', async () => {
    for (const sql of [
      'select id from conversas',
      'select texto from mensagens',
      'select * from demo.conversas',
      'select resultado from execucoes_eval',
      "update usuarios set papel = 'atendente'",
      "insert into usuarios (id, name, email, \"emailVerified\", papel) values ('x', 'x', 'x', true, 'atendente')",
      "update contas set password = 'x'",
      'set role atendente_agente',
    ])
      await expect(painel.query(sql), sql).rejects.toMatchObject(NEGADO);
  });

  it('visitante lê a conversa sem e-mail, sem telefone e sem os passos do modelo', async () => {
    const conversa = await como('demo', 'select * from conversas where id = $1', [id]);
    const mensagens = await como('demo', 'select * from mensagens where conversa_id = $1 order by id', [id]);
    expect(conversa.rows[0]).toMatchObject({ canal: 'papeis', contato_final: null, estado: 'bot' });
    expect(mensagens.rows[0].texto).toBe('meu e-mail é [e-mail oculto] e o número é [número oculto]');
    // O que não é contato continua legível.
    expect(mensagens.rows[1].texto).toBe('Achei o pedido 1: total R$ 119,90, até 5 dias úteis.');
    expect(mensagens.rows[1].tools).toEqual(['status_pedido', 'consultar_politicas']);
    const tudo = JSON.stringify([conversa.rows, mensagens.rows]);
    for (const dado of [EMAIL, '99876', '5432', 'cifrado', 'passos']) expect(tudo).not.toContain(dado);
  });

  it('visitante não chega às tabelas de verdade nem altera nada', async () => {
    for (const sql of [
      'select contato_cifrado from public.conversas',
      'select contato_final from public.conversas',
      'select texto from public.mensagens',
      'select resultado from public.execucoes_eval',
      'select email from public.usuarios',
      'select token from public.sessoes',
      "update conversas set estado = 'humano'",
      "update public.conversas set estado = 'humano'",
      "insert into public.mensagens (conversa_id, autor, texto) select id, 'humano', 'oi' from conversas",
      'delete from mensagens',
      'create table demo.x (a int)',
    ])
      await expect(como('demo', sql), sql).rejects.toMatchObject(NEGADO);
  });

  it.each([
    ['e-mail com espaços', 'fulano.t+1 @ mail.example', '[e-mail oculto]'],
    ['e-mail sem domínio completo', 'sou fulano@mail', 'sou [e-mail oculto]'],
    ['telefone com DDI', '+55 19 99876-5432 ok', '[número oculto] ok'],
    ['telefone só dígitos', '19998765432', '[número oculto]'],
    ['telefone sem DDD', 'liga 99876-5432', 'liga [número oculto]'],
    ['CPF', '123.456.789-09', '[número oculto]'],
    ['preço, prazo e data', '2 x R$ 1.059,90 em 10 dias, 23/12/2026', '2 x R$ 1.059,90 em 10 dias, 23/12/2026'],
  ])('máscara do visitante: %s', async (_nome, texto, esperado) => {
    expect((await dono.query('select mascarar_contato($1) as t', [texto])).rows[0].t).toBe(esperado);
  });

  it('evals do visitante também saem mascarados', async () => {
    const casos = [{ id: 'c1', categoria: 'x', pergunta: `sou\n${EMAIL}`, resposta: TELEFONE, checagens: [{ nome: 'a', passou: false }], nota: 5 }];
    const { rows } = await dono.query(
      "insert into execucoes_eval (modelo, total_casos, deterministicas, resultado) values ('papeis', 1, 0, $1) returning id",
      [JSON.stringify({ casos })],
    );
    const lido = await como('demo', 'select resultado from execucoes_eval where id = $1', [rows[0].id]);
    await dono.query('delete from execucoes_eval where id = $1', [rows[0].id]);
    expect(lido.rows[0].resultado.casos).toEqual([{ ...casos[0], pergunta: 'sou\n[e-mail oculto]', resposta: '[número oculto]' }]);
  });

  it('atendente muda o estado e escreve só como humano', async () => {
    expect((await como('atendente', "update conversas set estado = 'humano', atualizada_em = now() where id = $1", [id])).rowCount).toBe(1);
    await como('atendente', "insert into mensagens (conversa_id, autor, texto) values ($1, 'humano', 'oi, aqui é a Ana')", [id]);
    for (const sql of [
      "insert into mensagens (conversa_id, autor, texto) select id, 'agente', 'x' from conversas limit 1",
      "insert into mensagens (conversa_id, autor, texto) select id, 'cliente', 'x' from conversas limit 1",
      "update conversas set contato_final = '0000'",
      'select contato_hash from conversas',
      'select passos from mensagens',
      "update mensagens set texto = 'x'",
      'delete from conversas',
      'select email from usuarios',
    ])
      await expect(como('atendente', sql), sql).rejects.toMatchObject(NEGADO);
  });

  it('agente não escreve como humano, não lê o telefone cifrado nem o login, e não muda as políticas', async () => {
    for (const sql of [
      `insert into mensagens (conversa_id, autor, texto) values ('${id}', 'humano', 'x')`,
      'select contato_cifrado from conversas',
      'select password from contas',
      'select token from sessoes',
      'delete from conversas',
      "insert into documentos (arquivo, hash) values ('falso.md', 'x')",
      'delete from chunks',
      'set role painel_atendente',
    ])
      await expect(agente.query(sql), sql).rejects.toMatchObject(NEGADO);
  });

  it('o papel vale só dentro da transação: não sobra na conexão, nem depois de erro', async () => {
    // max: 1 no pool: a consulta seguinte usa a mesma conexão.
    await como('atendente', 'select 1');
    expect((await painel.query('select current_user, current_setting($1) as caminho', ['search_path'])).rows[0]).toEqual({
      current_user: 'atendente_painel',
      caminho: '"$user", public',
    });
    await expect(como('atendente', 'select * from nao_existe')).rejects.toThrow();
    await expect(painel.query('select id from conversas')).rejects.toMatchObject(NEGADO);
  });
});
