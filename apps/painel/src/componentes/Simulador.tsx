'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Mensagem } from '@/lib/tipos';
import { Historico } from './Historico';

type Props = {
  falar: (contato: string, texto: string) => Promise<string>;
  ler: (conversaId: string) => Promise<Mensagem[]>;
};

/** Chat de teste no navegador: cada aba é um "cliente" novo no mesmo webhook do WhatsApp. */
export function Simulador({ falar, ler }: Props) {
  const contato = useRef('');
  const [conversaId, setConversaId] = useState<string | null>(null);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [texto, setTexto] = useState('');
  const [esperando, setEsperando] = useState(false);
  const [erro, setErro] = useState('');

  // Depois da primeira mensagem, busca a conversa a cada 3 s: assim a fala de um atendente também aparece.
  useEffect(() => {
    if (!conversaId) return;
    const t = setInterval(() => ler(conversaId).then(setMensagens, () => {}), 3000);
    return () => clearInterval(t);
  }, [conversaId, ler]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const t = texto.trim();
    if (!t || esperando) return;
    contato.current ||= String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
    setTexto('');
    setErro('');
    setEsperando(true);
    try {
      const id = await falar(contato.current, t);
      setConversaId(id);
      setMensagens(await ler(id));
    } catch {
      setErro('Não foi possível falar com o agente. A API está no ar?');
    } finally {
      setEsperando(false);
    }
  }

  return (
    <section className="simulador">
      {conversaId && (
        <p className="meta">
          <Link href={`/conversas/${conversaId}`}>Ver esta conversa no painel</Link> (para assumir como atendente)
        </p>
      )}
      <Historico mensagens={mensagens} cliente="Você" />
      {esperando && <p className="digitando">Agente digitando…</p>}
      {erro && <p role="alert">{erro}</p>}
      <form onSubmit={enviar} className="linha">
        <input aria-label="Mensagem" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escreva como se fosse um cliente" />
        <button type="submit" disabled={esperando || !texto.trim()}>
          Enviar
        </button>
      </form>
    </section>
  );
}
