import { PlacarEvals } from '@/componentes/PlacarEvals';
import { criarSupabase } from '@/lib/supabase';
import type { ExecucaoEval } from '@/lib/tipos';

export default async function Evals() {
  const { data, error } = await (await criarSupabase())
    .from('execucoes_eval')
    .select('id, criada_em, modelo, total_casos, deterministicas, nota_media, resultado')
    .order('criada_em', { ascending: false })
    .limit(1)
    .maybeSingle<ExecucaoEval>();
  return (
    <>
      <h1>Evals · última execução</h1>
      {error ? <p role="alert">{error.message}</p> : <PlacarEvals execucao={data} />}
    </>
  );
}
