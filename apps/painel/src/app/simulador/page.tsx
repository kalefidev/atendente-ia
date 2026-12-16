import { Simulador } from '@/componentes/Simulador';
import { papel } from '@/lib/acesso';
import { falarNoSimulador, lerMensagens } from '../acoes';

export default async function SimuladorPagina() {
  if ((await papel()) !== 'atendente') return <p className="meta">O simulador chama o modelo de verdade: fica só para atendentes.</p>;
  return (
    <>
      <h1>Simulador</h1>
      <p className="meta">
        Fala com o agente pelo mesmo webhook do WhatsApp (canal &quot;simulador&quot;). A conversa aparece em Conversas e pode ser assumida.
      </p>
      <Simulador falar={falarNoSimulador} ler={lerMensagens} />
    </>
  );
}
