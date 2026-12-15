import { generateText, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import { createMCPClient, type MCPTransport } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import { fileURLToPath } from 'node:url';
import { protegerConfirmacao } from './guardrails.ts';
import { PROMPT } from './prompt.ts';
import { criarEmbedder } from './provedor.ts';
import { buscarNoSupabase, criarConsultarPoliticas } from './rag/consultar.ts';
import { criarSupabase } from './supabase.ts';

/** Tools que rodam no próprio agente (fora do MCP). Sem Supabase no .env, o RAG fica de fora. */
export function ferramentasInternas(env = process.env): ToolSet {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return {};
  return { consultar_politicas: criarConsultarPoliticas(buscarNoSupabase(criarSupabase(env), criarEmbedder(env))) };
}

export const MAX_PASSOS = 6;

/** Conecta no servidor MCP da loja: HTTP se MCP_URL existir, senão sobe o servidor por stdio. */
export async function conectarMcp(env = process.env, transporte?: MCPTransport) {
  const transport =
    transporte ??
    (env.MCP_URL
      ? { type: 'http' as const, url: env.MCP_URL, headers: { authorization: `Bearer ${env.MCP_TOKEN}` } }
      : new Experimental_StdioMCPTransport({
          command: process.execPath,
          args: ['--import', 'tsx', fileURLToPath(import.meta.resolve('@atendente/mcp-loja/stdio'))],
          env: env as Record<string, string>,
        }));
  return createMCPClient({ transport });
}

export function criarAgente({ model, tools }: { model: LanguageModel; tools: ToolSet }) {
  return async function responder(historico: ModelMessage[]) {
    const r = await generateText({
      model,
      instructions: PROMPT,
      messages: historico,
      tools: protegerConfirmacao(tools, historico),
      stopWhen: stepCountIs(MAX_PASSOS),
    });
    return { texto: r.text, mensagens: [...historico, ...r.response.messages] };
  };
}
