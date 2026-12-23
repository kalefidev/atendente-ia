import { PlacarEvals } from '@/componentes/PlacarEvals';
import { consultar } from '@/lib/acesso';
import type { ExecucaoEval } from '@/lib/tipos';

export default async function Evals() {
  const { rows } = await consultar((db) =>
    db.query<ExecucaoEval>(
      `select criada_em, modelo, total_casos, deterministicas, nota_media, resultado
       from execucoes_eval order by criada_em desc limit 1`,
    ),
  );
  return (
    <>
      <h1>Evals · última execução</h1>
      <PlacarEvals execucao={rows[0] ?? null} />
    </>
  );
}
