import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AcoesConversa } from '@/componentes/AcoesConversa';
import { AtualizaSozinho } from '@/componentes/AtualizaSozinho';
import { Historico } from '@/componentes/Historico';
import { papel } from '@/lib/acesso';
import { criarSupabase } from '@/lib/supabase';
import { COLUNAS_MENSAGEM, paraMensagem, ROTULO_ESTADO, type Conversa, type Mensagem } from '@/lib/tipos';
import { enviarComoHumano, mudarEstado } from '../../acoes';

export default async function ConversaPagina({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await criarSupabase();
  const [{ data: conversa }, { data: mensagens }, meuPapel] = await Promise.all([
    supabase.from('conversas').select('id, canal, contato_final, estado, atualizada_em').eq('id', id).maybeSingle<Conversa>(),
    supabase.from('mensagens').select(COLUNAS_MENSAGEM).eq('conversa_id', id).order('id').limit(200),
    papel(),
  ]);
  if (!conversa) notFound();

  return (
    <>
      <p>
        <Link href="/conversas">← Conversas</Link>
      </p>
      <h1>
        {conversa.canal} · final {conversa.contato_final} <span className={`selo ${conversa.estado}`}>{ROTULO_ESTADO[conversa.estado]}</span>
      </h1>
      <Historico mensagens={((mensagens ?? []) as Mensagem[]).map(paraMensagem)} />
      {meuPapel === 'atendente' ? (
        <AcoesConversa conversaId={conversa.id} estado={conversa.estado} mudarEstado={mudarEstado} enviar={enviarComoHumano} />
      ) : (
        <p className="meta">Visitante: só leitura. Assumir, responder e devolver ficam com os atendentes.</p>
      )}
      <AtualizaSozinho />
    </>
  );
}
