import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { dividir } from '../src/rag/dividir.ts';
import { criarConsultarPoliticas, montarContexto, SEM_CONTEXTO, type Trecho } from '../src/rag/consultar.ts';
import { PASTA_DOCS } from '../src/rag/indexar.ts';

const palavras = (n: number) => Array.from({ length: n }, (_, i) => `palavra${i}`).join(' ');

describe('dividir', () => {
  it('texto curto vira um trecho só', () => {
    expect(dividir('  Frete grátis acima de R$ 199.  ')).toEqual(['Frete grátis acima de R$ 199.']);
  });

  it('respeita o tamanho máximo e não parte palavras', () => {
    const texto = palavras(400);
    const trechos = dividir(texto, 800, 120);
    expect(trechos.length).toBeGreaterThan(1);
    for (const t of trechos) {
      expect(t.length).toBeLessThanOrEqual(800);
      for (const p of t.split(' ')) expect(p).toMatch(/^palavra\d+$/);
    }
  });

  it('trechos vizinhos se sobrepõem e juntos cobrem o texto todo', () => {
    const texto = palavras(400);
    const trechos = dividir(texto, 800, 120);
    for (let i = 1; i < trechos.length; i++) {
      const fimAnterior = trechos[i - 1].split(' ').at(-1)!;
      expect(trechos[i].split(' ')).toContain(fimAnterior);
    }
    expect(new Set(trechos.flatMap((t) => t.split(' '))).size).toBe(400);
  });

  it('prefere cortar no fim do parágrafo', () => {
    const texto = `${'a'.repeat(500)}.\n\n${'b'.repeat(500)}.`;
    expect(dividir(texto, 800, 120)[0]).toBe(`${'a'.repeat(500)}.`);
  });

  it('os documentos da loja cabem em trechos de até 800 caracteres', async () => {
    const texto = await readFile(`${PASTA_DOCS}/frete.md`, 'utf8');
    const trechos = dividir(texto);
    expect(trechos.length).toBeGreaterThan(1);
    expect(Math.max(...trechos.map((t) => t.length))).toBeLessThanOrEqual(800);
  });
});

describe('contexto do RAG', () => {
  const trechos: Trecho[] = [
    { arquivo: 'frete.md', conteudo: 'Pedidos a partir de R$ 199,00 têm frete grátis.', similaridade: 0.82 },
    { arquivo: 'prazos.md', conteudo: 'Postado em até 2 dias úteis.', similaridade: 0.71 },
  ];

  it('cada trecho vem com a fonte para citar', () => {
    const ctx = montarContexto(trechos);
    expect(ctx).toContain('[fonte: frete.md]\nPedidos a partir de R$ 199,00');
    expect(ctx).toContain('[fonte: prazos.md]\nPostado em até 2 dias úteis.');
    expect(ctx).toMatch(/cite a fonte/);
  });

  it('sem trechos manda não inventar e chamar um atendente', () => {
    expect(montarContexto([])).toBe(SEM_CONTEXTO);
    expect(SEM_CONTEXTO).toContain('Não sei, vou chamar um atendente.');
  });

  it('a tool consultar_politicas repassa a pergunta e devolve o contexto montado', async () => {
    const perguntas: string[] = [];
    const consultar = criarConsultarPoliticas(async (p) => (perguntas.push(p), trechos));
    const r = await consultar.execute!({ pergunta: 'o frete é grátis?' }, { toolCallId: 't1', messages: [], context: {} });
    expect(perguntas).toEqual(['o frete é grátis?']);
    expect(r).toBe(montarContexto(trechos));
  });
});
