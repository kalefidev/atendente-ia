import { dataHora, type Mensagem } from '@/lib/tipos';

const AUTOR = { cliente: 'Cliente', agente: 'Agente', humano: 'Atendente' } as const;

export function Historico({ mensagens, cliente = AUTOR.cliente }: { mensagens: Mensagem[]; cliente?: string }) {
  if (!mensagens.length) return <p className="vazio">Nenhuma mensagem ainda.</p>;
  return (
    <ol className="historico">
      {mensagens.map((m) => (
        <li key={m.id} className={`fala ${m.autor}`}>
          <small>
            {m.autor === 'cliente' ? cliente : AUTOR[m.autor]} · {dataHora(m.criada_em)}
          </small>
          <p>{m.texto}</p>
          {!!m.tools?.length && <small className="tools">tools: {m.tools.join(', ')}</small>}
        </li>
      ))}
    </ol>
  );
}
