/** Minimal structural view of the Anthropic SDK client so the engine and parser can be tested with a fake. */
export interface LlmContentBlock {
  type: string;
  [key: string]: unknown;
}

export interface LlmMessage {
  content: LlmContentBlock[];
  stop_reason: string | null;
}

export interface LlmStream extends AsyncIterable<unknown> {
  finalMessage(): Promise<LlmMessage>;
  abort(): void;
}

export interface AnthropicLike {
  messages: {
    stream(body: Record<string, unknown>, options?: { signal?: AbortSignal }): LlmStream;
  };
}
