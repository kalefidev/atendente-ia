import { createServer, type Server } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { configDoAmbiente, criarServidor } from './servidor.ts';
import type { ConfigLoja } from './api.ts';

/** MCP por HTTP streamable, sem sessão, protegido por token Bearer. */
export function criarServidorHttp(config: ConfigLoja, token: string): Server {
  return createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{"erro":"token inválido"}');
      return;
    }
    const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const servidor = criarServidor(config);
    res.on('close', () => void servidor.close());
    await servidor.connect(transporte);
    await transporte.handleRequest(req, res);
  });
}

if (import.meta.main) {
  const token = process.env.MCP_TOKEN;
  if (!token) throw new Error('Defina MCP_TOKEN no .env');
  const porta = Number(process.env.MCP_PORT ?? 3333);
  criarServidorHttp(configDoAmbiente(), token).listen(porta, () =>
    console.log(`MCP da loja em http://localhost:${porta}/mcp`),
  );
}
