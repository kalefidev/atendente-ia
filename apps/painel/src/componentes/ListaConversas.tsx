import Link from 'next/link';
import { dataHora, ESTADOS, nomeContato, ROTULO_ESTADO, type Conversa } from '@/lib/tipos';

export function FiltroEstado({ atual }: { atual?: string }) {
  const opcoes = [{ valor: '', rotulo: 'Todas' }, ...ESTADOS.map((e) => ({ valor: e, rotulo: ROTULO_ESTADO[e] }))];
  return (
    <nav className="filtro" aria-label="Filtrar por estado">
      {opcoes.map((o) => (
        <Link
          key={o.valor}
          href={o.valor ? `/conversas?estado=${o.valor}` : '/conversas'}
          aria-current={(atual ?? '') === o.valor ? 'page' : undefined}
        >
          {o.rotulo}
        </Link>
      ))}
    </nav>
  );
}

export function ListaConversas({ conversas }: { conversas: Conversa[] }) {
  if (!conversas.length) return <p className="vazio">Nenhuma conversa neste filtro.</p>;
  return (
    <table className="tabela">
      <thead>
        <tr>
          <th>Contato</th>
          <th>Canal</th>
          <th>Estado</th>
          <th>Última atividade</th>
        </tr>
      </thead>
      <tbody>
        {conversas.map((c) => (
          <tr key={c.id}>
            <td>
              <Link href={`/conversas/${c.id}`}>{nomeContato(c)}</Link>
            </td>
            <td>{c.canal}</td>
            <td>
              <span className={`selo ${c.estado}`}>{ROTULO_ESTADO[c.estado]}</span>
            </td>
            <td>{dataHora(c.atualizada_em)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
