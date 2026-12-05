import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicLike, LlmStream } from '@/shared/llm/llm';

type StreamBody = Parameters<Anthropic['messages']['stream']>[0];
type StreamOptions = Parameters<Anthropic['messages']['stream']>[1];

/** Wraps the official SDK client in the structural interface the engine and parser use. */
export function createAnthropicClient(apiKey: string): AnthropicLike {
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  return {
    messages: {
      stream: (body, options) => client.messages.stream(body as unknown as StreamBody, options as StreamOptions) as unknown as LlmStream,
    },
  };
}
