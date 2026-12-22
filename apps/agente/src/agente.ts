import { generateText, stepCountIs, tool, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import { createMCPClient, type MCPTransport } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { protegerConfirmacao, protegerEmail } from './guardrails.ts';
import { PROMPT } from './prompt.ts';
import { criarEmbedder } from './provedor.ts';
import { buscarNoSupabase, criarConsultarPoliticas } from './rag/consultar.ts';
import { criarSupabase } from './supabase.ts';

/** Quem decide o estado é o webhook: ao ver esta tool chamada, marca a conversa como aguardando_humano. */
export const chamarAtendente = tool({
  description:
    'Passa a conversa para um atendente humano. Use quando não souber responder, quando as políticas não ' +
    'cobrirem a dúvida, quando uma tool falhar sem saída ou quando o cliente pedir para falar com uma pessoa.',
  inputSchema: z.object({ motivo: z.string().describe('Resumo curto do motivo') }),
  execute: async () => 'Atendente chamado. Avise o cliente que uma pessoa da equipe vai continuar a conversa por aqui.',
});

/** Tools que rodam no próprio agente (fora do MCP). Sem Supabase no .env, o RAG fica de fora. */
export function ferramentasInternas(env = process.env): ToolSet {
  const tools: ToolSet = { chamar_atendente: chamarAtendente };
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
    tools.consultar_politicas = criarConsultarPoliticas(buscarNoSupabase(criarSupabase(env), criarEmbedder(env)));
  return tools;
}

export const MAX_PASSOS = 6;

/** Conecta no servidor MCP da loja: HTTP se MCP_URL existir, senão sobe o servidor por stdio. */
export async function conectarMcp(env = process.env, transporte?: MCPTransport, origem?: string) {
  const headers: Record<string, string> = { authorization: `Bearer ${env.MCP_TOKEN}` };
  if (origem) headers['x-origem'] = origem;
  const transport =
    transporte ??
    (env.MCP_URL
      ? { type: 'http' as const, url: env.MCP_URL, headers }
      : new Experimental_StdioMCPTransport({
          command: process.execPath,
          args: ['--import', 'tsx', fileURLToPath(import.meta.resolve('@atendente/mcp-loja/stdio'))],
          env: env as Record<string, string>,
        }));
  return createMCPClient({ transport });
}

export function criarAgente({ model, tools, maxRetries }: { model: LanguageModel; tools: ToolSet; maxRetries?: number }) {
  return async function responder(historico: ModelMessage[]) {
    const r = await generateText({
      model,
      instructions: PROMPT,
      messages: historico,
      tools: protegerConfirmacao(protegerEmail(tools, historico), historico),
      stopWhen: stepCountIs(MAX_PASSOS),
      maxRetries,
    });
    return {
      texto: r.text,
      mensagens: [...historico, ...r.responseMessages],
      /** Só o que este turno produziu (chamadas de tool, resultados e a resposta): vai para a memória. */
      novas: r.responseMessages,
      tools: r.steps.flatMap((s) => s.toolCalls.map((t) => t.toolName)),
    };
  };
}
