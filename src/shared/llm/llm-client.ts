import type { AnthropicLike } from '@/shared/llm/llm';
import type { ServerConfig } from '@/shared/server/config';
import { createOllamaClient } from '@/shared/llm/ollama';

export type LlmClientResult = { ok: true; client: AnthropicLike } | { ok: false; message: string };

/** The model client for the configured provider. Ollama needs no key; Anthropic needs ANTHROPIC_API_KEY. */
export async function getLlmClient(config: ServerConfig): Promise<LlmClientResult> {
  if (config.provider === 'ollama') {
    return { ok: true, client: createOllamaClient({ baseUrl: config.ollamaBaseUrl, numCtx: config.ollamaNumCtx }) };
  }
  if (!config.apiKey) {
    return { ok: false, message: 'LLM_PROVIDER is "anthropic" but ANTHROPIC_API_KEY is empty. Add the key to .env.local, or set LLM_PROVIDER=ollama.' };
  }
  // Imported lazily so the Ollama setup never loads the Anthropic SDK.
  const { createAnthropicClient } = await import('@/shared/llm/anthropic');
  return { ok: true, client: createAnthropicClient(config.apiKey) };
}
