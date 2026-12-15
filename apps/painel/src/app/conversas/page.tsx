import { AtualizaSozinho } from '@/componentes/AtualizaSozinho';
import { FiltroEstado, ListaConversas } from '@/componentes/ListaConversas';
import { criarSupabase } from '@/lib/supabase';
import { ESTADOS, type Conversa, type Estado } from '@/lib/tipos';

export default async function Conversas({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const supabase = await criarSupabase();
  let consulta = supabase
    .from('conversas')
    .select('id, canal, contato_final, estado, atualizada_em')
    .order('atualizada_em', { ascending: false })
    .limit(100);
  if (ESTADOS.includes(estado as Estado)) consulta = consulta.eq('estado', estado!);
  const { data, error } = await consulta;

  return (
    <>
      <h1>Conversas</h1>
      <FiltroEstado atual={estado} />
      {error ? <p role="alert">{error.message}</p> : <ListaConversas conversas={(data ?? []) as Conversa[]} />}
      <AtualizaSozinho />
    </>
  );
}
