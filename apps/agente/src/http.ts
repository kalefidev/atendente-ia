import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import type { ModelMessage } from 'ai';
import { z } from 'zod';
import { conectarMcp, criarAgente, ferramentasInternas } from './agente.ts';
import { criarMemoria, type Memoria } from './memoria.ts';
import { criarModelo } from './provedor.ts';
import { criarSupabase } from './supabase.ts';

export type Responder = (historico: ModelMessage[]) => Promise<{ texto: string; novas: ModelMessage[]; tools: string[] }>;

export const FALHA = 'Desculpe, tive um problema técnico agora. Vou chamar um atendente.';

const Entrada = z.object({
  id: z.string().min(1).max(200).describe('id da mensagem no canal, para idempotência'),
  canal: z.string().min(1).max(30),
  contato: z.string().min(4).max(60),
  texto: z.string().trim().min(1).max(4000),
});

/** Webhook do atendimento: POST /mensagens {id, canal, contato, texto} → {conversaId, estado, resposta}. */
export function criarApp({ memoria, responder, token, historicoMax = 20 }: {
  memoria: Memoria;
  responder: Responder;
  token: string;
  historicoMax?: number;
}) {
  const app = new Hono();
  app.get('/saude', (c) => c.json({ ok: true }));
  app.use('/mensagens', bearerAuth({ token }));

  app.post('/mensagens', async (c) => {
    const entrada = Entrada.safeParse(await c.req.json().catch(() => null));
    if (!entrada.success) return c.json({ erro: 'corpo inválido', detalhes: z.flattenError(entrada.error).fieldErrors }, 400);
    const { id, canal, contato, texto } = entrada.data;

    const conversa = await memoria.abrirConversa(canal, contato);
    const saida = { conversaId: conversa.id, estado: conversa.estado, resposta: null as string | null };
    if (!(await memoria.registrar(conversa.id, 'cliente', texto, { idExterno: id })))
      return c.json({ ...saida, duplicada: true });
    // Conversa com humano (ou esperando um): o agente fica quieto.
    if (conversa.estado !== 'bot') return c.json(saida);

    let r: Awaited<ReturnType<Responder>>;
    try {
      r = await responder(await memoria.historico(conversa.id, historicoMax));
    } catch (erro) {
      console.error('[agente]', (erro as Error).message);
      r = { texto: FALHA, novas: [], tools: ['chamar_atendente'] };
    }
    const resposta = r.texto.trim() || FALHA;
    await memoria.registrar(conversa.id, 'agente', resposta, { passos: r.novas });
    if (resposta === FALHA || r.tools.includes('chamar_atendente')) {
      await memoria.mudarEstado(conversa.id, 'aguardando_humano');
      saida.estado = 'aguardando_humano';
    }
    return c.json({ ...saida, resposta });
  });

  return app;
}

if (import.meta.main) {
  const { WEBHOOK_TOKEN: token, CONTATO_SEGREDO: segredo } = process.env;
  if (!token || !segredo) throw new Error('Defina WEBHOOK_TOKEN e CONTATO_SEGREDO no .env');
  const mcp = await conectarMcp();
  const responder = criarAgente({ model: criarModelo(), tools: { ...(await mcp.tools()), ...ferramentasInternas() } });
  const app = criarApp({ memoria: criarMemoria(criarSupabase(), segredo), responder, token });
  serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) }, (info) =>
    console.log(`API do agente em http://localhost:${info.port} (POST /mensagens)`),
  );
}
