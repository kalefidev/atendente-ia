import { createAdaptorServer } from '@hono/node-server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Server } from 'node:http';
import { configDoAmbiente, criarServidor } from './servidor.ts';
import type { ConfigLoja } from './api.ts';

/** MCP por HTTP streamable, sem sessão e com resposta JSON, protegido por token Bearer. Serve local e na Vercel. */
export function criarHandlerMcp(config: ConfigLoja, token: string | undefined) {
  if (!token) throw new Error('Defina MCP_TOKEN');
  return async (req: Request): Promise<Response> => {
    if (req.headers.get('authorization') !== `Bearer ${token}`)
      return Response.json({ erro: 'token inválido' }, { status: 401 });
    const transporte = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const servidor = criarServidor({ ...config, origem: req.headers.get('x-origem') ?? undefined });
    await servidor.connect(transporte);
    try {
      return await transporte.handleRequest(req);
    } finally {
      void servidor.close();
    }
  };
}

/** Servidor Node (ainda sem listen) com o mesmo handler. */
export function criarServidorHttp(config: ConfigLoja, token: string): Server {
  return createAdaptorServer({ fetch: criarHandlerMcp(config, token) }) as Server;
}

if (import.meta.main) {
  const porta = Number(process.env.MCP_PORT ?? 3333);
  criarServidorHttp(configDoAmbiente(), process.env.MCP_TOKEN!).listen(porta, () =>
    console.log(`MCP da loja em http://localhost:${porta}/mcp`),
  );
}
