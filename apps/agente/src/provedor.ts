import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';

/** Escolhe o modelo por LLM_PROVIDER (google padrão, anthropic opcional). */
export function criarModelo(env = process.env): LanguageModel {
  if (env.LLM_PROVIDER === 'anthropic')
    return createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(env.LLM_MODEL || 'claude-haiku-5-5');
  const apiKey = env.GOOGLE_API_KEY || env.GOOGLE_GENERATIVE_AI_API_KEY;
  return createGoogleGenerativeAI({ apiKey })(env.LLM_MODEL || 'gemini-flash-latest');
}
