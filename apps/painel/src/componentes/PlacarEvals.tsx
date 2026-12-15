import { dataHora, type ExecucaoEval } from '@/lib/tipos';

export function PlacarEvals({ execucao }: { execucao: ExecucaoEval | null }) {
  if (!execucao) return <p className="vazio">Nenhuma execução ainda. Rode `npm run evals`.</p>;
  const falhas = execucao.resultado.casos.filter((c) => c.erro || c.checagens.some((ch) => !ch.passou));
  return (
    <>
      <dl className="placar">
        <div>
          <dt>Checagens determinísticas</dt>
          <dd>{Number(execucao.deterministicas).toLocaleString('pt-BR')}%</dd>
        </div>
        <div>
          <dt>Nota do juiz</dt>
          <dd>{execucao.nota_media == null ? '-' : `${Number(execucao.nota_media).toLocaleString('pt-BR')} / 5`}</dd>
        </div>
        <div>
          <dt>Casos</dt>
          <dd>{execucao.total_casos}</dd>
        </div>
      </dl>
      <p className="meta">
        {execucao.modelo} · {dataHora(execucao.criada_em)}
      </p>
      <h2>Casos que falharam ({falhas.length})</h2>
      {falhas.length ? (
        <ul className="falhas">
          {falhas.map((c) => (
            <li key={c.id}>
              <strong>{c.id}</strong> <span className="meta">({c.categoria})</span>
              <p>
                Falhou em: {c.erro ? `erro: ${c.erro}` : c.checagens.filter((ch) => !ch.passou).map((ch) => ch.nome).join(', ')}
              </p>
              <p className="meta">Pergunta: {c.pergunta}</p>
              {c.resposta && <p className="meta">Resposta: {c.resposta}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="vazio">Todos os casos passaram.</p>
      )}
    </>
  );
}
