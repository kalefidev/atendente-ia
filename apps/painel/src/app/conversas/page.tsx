import { AtualizaSozinho } from '@/componentes/AtualizaSozinho';
import { FiltroEstado, ListaConversas } from '@/componentes/ListaConversas';
import { consultar } from '@/lib/acesso';
import { ESTADOS, type Conversa, type Estado } from '@/lib/tipos';

export default async function Conversas({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const filtro = ESTADOS.includes(estado as Estado) ? estado : null;
  const { rows: conversas } = await consultar((db) =>
    db.query<Conversa>(
      `select id, canal, contato_final, estado, atualizada_em from conversas
       where $1::text is null or estado = $1 order by atualizada_em desc limit 100`,
      [filtro],
    ),
  );

  return (
    <>
      <h1>Conversas</h1>
      <FiltroEstado atual={estado} />
      <ListaConversas conversas={conversas} />
      <AtualizaSozinho />
    </>
  );
}
