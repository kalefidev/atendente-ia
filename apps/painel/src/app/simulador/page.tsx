import { Simulador } from '@/componentes/Simulador';
import { falarNoSimulador, lerMensagens } from '../acoes';

export default function SimuladorPagina() {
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
