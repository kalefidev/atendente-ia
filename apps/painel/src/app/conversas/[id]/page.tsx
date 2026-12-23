import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AcoesConversa } from '@/componentes/AcoesConversa';
import { AtualizaSozinho } from '@/componentes/AtualizaSozinho';
import { Historico } from '@/componentes/Historico';
import { consultar, papel } from '@/lib/acesso';
import { nomeContato, ROTULO_ESTADO, SQL_MENSAGENS, type Conversa, type Mensagem } from '@/lib/tipos';
import { enviarComoHumano, mudarEstado } from '../../acoes';

export default async function ConversaPagina({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { conversa, mensagens } = await consultar(async (db) => ({
    conversa: (await db.query<Conversa>('select id, canal, contato_final, estado, atualizada_em from conversas where id = $1', [id])).rows[0],
    mensagens: (await db.query<Mensagem>(SQL_MENSAGENS, [id])).rows,
  }));
  if (!conversa) notFound();

  return (
    <>
      <p>
        <Link href="/conversas">← Conversas</Link>
      </p>
      <h1>
        {conversa.canal} · {nomeContato(conversa)} <span className={`selo ${conversa.estado}`}>{ROTULO_ESTADO[conversa.estado]}</span>
      </h1>
      <Historico mensagens={mensagens} />
      {(await papel()) === 'atendente' ? (
        <AcoesConversa conversaId={conversa.id} estado={conversa.estado} mudarEstado={mudarEstado} enviar={enviarComoHumano} />
      ) : (
        <p className="meta">Visitante: só leitura. Assumir, responder e devolver ficam com os atendentes.</p>
      )}
      <AtualizaSozinho />
    </>
  );
}
