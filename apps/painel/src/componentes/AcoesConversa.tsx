'use client';

import { useState, useTransition, type FormEvent } from 'react';
import type { Estado } from '@/lib/tipos';

type Props = {
  conversaId: string;
  estado: Estado;
  mudarEstado: (conversaId: string, estado: Estado) => Promise<void>;
  enviar: (conversaId: string, texto: string) => Promise<void>;
};

/** Assumir (o agente para de responder), responder como atendente e devolver ao agente. */
export function AcoesConversa({ conversaId, estado, mudarEstado, enviar }: Props) {
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, iniciar] = useTransition();

  const rodar = (acao: () => Promise<void>) =>
    iniciar(async () => {
      setErro('');
      try {
        await acao();
      } catch (e) {
        setErro((e as Error).message);
      }
    });

  if (estado !== 'humano')
    return (
      <div className="acoes">
        <button onClick={() => rodar(() => mudarEstado(conversaId, 'humano'))} disabled={ocupado}>
          Assumir atendimento
        </button>
        {erro && <p role="alert">{erro}</p>}
      </div>
    );

  function responder(e: FormEvent) {
    e.preventDefault();
    rodar(async () => {
      await enviar(conversaId, texto);
      setTexto('');
    });
  }

  return (
    <form className="acoes" onSubmit={responder}>
      <label htmlFor="resposta">Responder como atendente</label>
      <textarea id="resposta" value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} />
      <div className="linha">
        <button type="submit" disabled={ocupado || !texto.trim()}>
          Enviar
        </button>
        <button type="button" className="secundario" onClick={() => rodar(() => mudarEstado(conversaId, 'bot'))} disabled={ocupado}>
          Devolver ao agente
        </button>
      </div>
      {erro && <p role="alert">{erro}</p>}
    </form>
  );
}
