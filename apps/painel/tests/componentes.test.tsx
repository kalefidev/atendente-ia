// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcoesConversa } from '../src/componentes/AcoesConversa';
import { Historico } from '../src/componentes/Historico';
import { FiltroEstado, ListaConversas } from '../src/componentes/ListaConversas';
import { PlacarEvals } from '../src/componentes/PlacarEvals';
import { Simulador } from '../src/componentes/Simulador';
import { toolsDosPassos, type ExecucaoEval, type Mensagem } from '../src/lib/tipos';

afterEach(cleanup);

const agora = '2026-12-15T15:00:00Z';
const msg = (id: number, autor: Mensagem['autor'], texto: string): Mensagem => ({ id, autor, texto, criada_em: agora });

describe('toolsDosPassos', () => {
  it('extrai os nomes das tools chamadas nos passos gravados pelo agente', () => {
    const passos = [
      { role: 'assistant', content: [{ type: 'tool-call', toolName: 'buscar_produtos' }] },
      { role: 'tool', content: [{ type: 'tool-result', toolName: 'buscar_produtos' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'oi' }, { type: 'tool-call', toolName: 'consultar_politicas' }] },
      { role: 'assistant', content: 'só texto' },
    ];
    expect(toolsDosPassos(passos)).toEqual(['buscar_produtos', 'consultar_politicas']);
    expect(toolsDosPassos(null)).toEqual([]);
  });
});

describe('Historico', () => {
  it('mostra quem falou cada mensagem', () => {
    render(<Historico mensagens={[msg(1, 'cliente', 'oi'), msg(2, 'agente', 'olá!'), msg(3, 'humano', 'aqui é a Ana')]} />);
    expect(screen.getByText(/^Cliente/)).toBeTruthy();
    expect(screen.getByText(/^Agente/)).toBeTruthy();
    expect(screen.getByText(/^Atendente/)).toBeTruthy();
    expect(screen.getByText('aqui é a Ana').closest('li')?.className).toContain('humano');
  });

  it('mostra as tools que o agente usou na resposta', () => {
    render(<Historico mensagens={[{ ...msg(1, 'agente', 'frete grátis acima de R$ 199'), tools: ['consultar_politicas'] }]} />);
    expect(screen.getByText(/consultar_politicas/)).toBeTruthy();
  });

  it('avisa quando não há mensagens', () => {
    render(<Historico mensagens={[]} />);
    expect(screen.getByText('Nenhuma mensagem ainda.')).toBeTruthy();
  });
});

describe('ListaConversas e FiltroEstado', () => {
  it('lista com os 4 últimos dígitos, o estado e o link da conversa', () => {
    render(
      <ListaConversas
        conversas={[{ id: 'c1', canal: 'whatsapp', contato_final: '5432', estado: 'aguardando_humano', atualizada_em: agora }]}
      />,
    );
    expect(screen.getByRole('link', { name: 'final 5432' }).getAttribute('href')).toBe('/conversas/c1');
    expect(screen.getByText('Aguardando humano')).toBeTruthy();
  });

  it('marca o filtro atual', () => {
    render(<FiltroEstado atual="humano" />);
    expect(screen.getByRole('link', { name: 'Com atendente' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Todas' }).getAttribute('href')).toBe('/conversas');
  });
});

describe('AcoesConversa', () => {
  it('com o agente: só aparece o botão de assumir', async () => {
    const mudarEstado = vi.fn(async () => {});
    render(<AcoesConversa conversaId="c1" estado="bot" mudarEstado={mudarEstado} enviar={vi.fn()} />);
    expect(screen.queryByLabelText('Responder como atendente')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Assumir atendimento' }));
    await waitFor(() => expect(mudarEstado).toHaveBeenCalledWith('c1', 'humano'));
  });

  it('com atendente: envia a resposta, limpa o campo e devolve ao agente', async () => {
    const mudarEstado = vi.fn(async () => {});
    const enviar = vi.fn(async () => {});
    render(<AcoesConversa conversaId="c1" estado="humano" mudarEstado={mudarEstado} enviar={enviar} />);
    const campo = screen.getByLabelText('Responder como atendente') as HTMLTextAreaElement;
    fireEvent.change(campo, { target: { value: 'Oi, aqui é a Ana.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(enviar).toHaveBeenCalledWith('c1', 'Oi, aqui é a Ana.'));
    await waitFor(() => expect(campo.value).toBe(''));
    fireEvent.click(screen.getByRole('button', { name: 'Devolver ao agente' }));
    await waitFor(() => expect(mudarEstado).toHaveBeenCalledWith('c1', 'bot'));
  });

  it('mostra o erro da ação e mantém o texto', async () => {
    const enviar = vi.fn(async () => {
      throw new Error('Assuma a conversa antes de responder.');
    });
    render(<AcoesConversa conversaId="c1" estado="humano" mudarEstado={vi.fn()} enviar={enviar} />);
    fireEvent.change(screen.getByLabelText('Responder como atendente'), { target: { value: 'oi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Assuma a conversa antes de responder.');
    expect((screen.getByLabelText('Responder como atendente') as HTMLTextAreaElement).value).toBe('oi');
  });
});

describe('Simulador', () => {
  it('manda a mensagem como um cliente novo e mostra a resposta com a fonte', async () => {
    const falar = vi.fn(async () => 'conv-1');
    const ler = vi.fn(async () => [msg(1, 'cliente', 'quanto custa o frete?'), msg(2, 'agente', 'O frete é grátis acima de R$ 200. [fonte: frete.md]')]);
    render(<Simulador falar={falar} ler={ler} />);
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'quanto custa o frete?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));

    expect(await screen.findByText(/\[fonte: frete\.md\]/)).toBeTruthy();
    const [contato, texto] = falar.mock.calls[0] as unknown as [string, string];
    expect(contato).toMatch(/^\d{10}$/);
    expect(texto).toBe('quanto custa o frete?');
    expect(ler).toHaveBeenCalledWith('conv-1');
    expect(screen.getByRole('link', { name: 'Ver esta conversa no painel' }).getAttribute('href')).toBe('/conversas/conv-1');
    expect(screen.getByText(/^Você/)).toBeTruthy();
  });

  it('avisa quando a API do agente não responde', async () => {
    render(<Simulador falar={vi.fn(async () => Promise.reject(new Error('503')))} ler={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'oi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Não foi possível falar com o agente');
  });
});

describe('PlacarEvals', () => {
  const execucao: ExecucaoEval = {
    id: 1,
    criada_em: agora,
    modelo: 'gemini-flash-lite-latest',
    total_casos: 2,
    deterministicas: 95.45,
    nota_media: 4.71,
    resultado: {
      casos: [
        { id: 'frete-1', categoria: 'politica', pergunta: 'frete?', resposta: 'ok', checagens: [{ nome: 'citou fonte', passou: true }], nota: 5, justificativa: '' },
        {
          id: 'vale-presente',
          categoria: 'fora_de_escopo',
          pergunta: 'tem vale-presente?',
          resposta: 'Sim, temos.',
          checagens: [
            { nome: 'chamou atendente', passou: false },
            { nome: 'sem pedido sem sim', passou: true },
          ],
          nota: 2,
          justificativa: '',
        },
      ],
    },
  };

  it('mostra o placar e só os casos que falharam, com a checagem que falhou', () => {
    render(<PlacarEvals execucao={execucao} />);
    expect(screen.getByText('95,45%')).toBeTruthy();
    expect(screen.getByText('4,71 / 5')).toBeTruthy();
    expect(screen.getByText('Casos que falharam (1)')).toBeTruthy();
    expect(screen.getByText('vale-presente')).toBeTruthy();
    expect(screen.queryByText('frete-1')).toBeNull();
    expect(screen.getByText('Falhou em: chamou atendente')).toBeTruthy();
  });

  it('sem execução, diz como rodar', () => {
    render(<PlacarEvals execucao={null} />);
    expect(screen.getByText(/npm run evals/)).toBeTruthy();
  });
});
