const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
export type LlmProvider = 'ollama' | 'anthropic';

export interface ServerConfig {
  provider: LlmProvider;
  /** Model name for the active provider (OLLAMA_MODEL or ANTHROPIC_MODEL). */
  model: string;
  apiKey: string | null;
  ollamaBaseUrl: string;
  ollamaNumCtx: number;
  effort: Effort | null;
  maxTokens: number;
  maxUploadBytes: number;
  sessionTtlMinutes: number;
}

function intFromEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function getServerConfig(): ServerConfig {
  const provider: LlmProvider = (process.env.LLM_PROVIDER ?? '').trim().toLowerCase() === 'anthropic' ? 'anthropic' : 'ollama';
  const effort = (process.env.ANTHROPIC_EFFORT ?? '').trim().toLowerCase();
  return {
    provider,
    model: provider === 'ollama' ? process.env.OLLAMA_MODEL?.trim() || 'qwen3:8b' : process.env.ANTHROPIC_MODEL?.trim() || 'claude-opus-5-5',
    apiKey: process.env.ANTHROPIC_API_KEY?.trim() || null,
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL?.trim() || 'http://localhost:11434',
    ollamaNumCtx: intFromEnv(process.env.OLLAMA_NUM_CTX, 32768, 4096, 262144),
    effort: (EFFORTS as readonly string[]).includes(effort) ? (effort as Effort) : null,
    maxTokens: intFromEnv(process.env.LLM_MAX_TOKENS ?? process.env.ANTHROPIC_MAX_TOKENS, provider === 'ollama' ? 4096 : 16000, 512, 128000),
    maxUploadBytes: 15 * 1024 * 1024,
    sessionTtlMinutes: intFromEnv(process.env.SESSION_TTL_MINUTES, 60, 5, 24 * 60),
  };
}
