import { configDoAmbiente, criarHandlerMcp } from '@atendente/mcp-loja';

// Servidor MCP da loja por HTTP (sem sessão), o mesmo do `npm run mcp:http`.
export const maxDuration = 30;

let handler: ((req: Request) => Promise<Response>) | undefined;
const mcp = (req: Request) => (handler ??= criarHandlerMcp(configDoAmbiente(), process.env.MCP_TOKEN))(req);
export { mcp as GET, mcp as POST, mcp as DELETE };
