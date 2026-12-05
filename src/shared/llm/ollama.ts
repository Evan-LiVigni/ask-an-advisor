/**
 * Ollama provider: runs the advisor on a model on this computer, so the audit never leaves it.
 *
 * The engine speaks a small Anthropic-shaped interface (AnthropicLike). This adapter translates
 * that request into Ollama's native /api/chat format (system text, tools as JSON-Schema functions,
 * tool calls and tool results) and translates Ollama's NDJSON stream back into the text-delta
 * events and final message (text + tool_use blocks, stop_reason) the engine expects.
 */
import type { AnthropicLike, LlmContentBlock, LlmMessage, LlmStream } from '@/shared/llm/llm';

export interface OllamaOptions {
  baseUrl: string;
  /** Context window in tokens. Ollama's default is far too small for an audit plus tool results. */
  numCtx: number;
  fetchImpl?: typeof fetch;
}

/** An error with a message written for the student (shown in the chat as is). */
export class OllamaError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly userMessage: string,
  ) {
    super(message);
    this.name = 'OllamaError';
  }
}

interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> | string };
}

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
}

export interface OllamaRequest {
  model: string;
  messages: OllamaMessage[];
  tools?: Array<{ type: 'function'; function: { name: string; description: string; parameters: unknown } }>;
  stream: true;
  options: { num_ctx: number; num_predict?: number };
}

type Block = Record<string, unknown>;

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b): b is Block => Boolean(b) && typeof b === 'object' && (b as Block).type === 'text')
    .map((b) => String(b.text ?? ''))
    .join('\n\n');
}

/** Anthropic-style request body → Ollama /api/chat request. Exported for tests. */
export function toOllamaRequest(body: Record<string, unknown>, numCtx: number): OllamaRequest {
  const messages: OllamaMessage[] = [];
  const system = textOf(body.system);
  if (system) messages.push({ role: 'system', content: system });

  const toolNames = new Map<string, string>();
  for (const raw of Array.isArray(body.messages) ? (body.messages as Block[]) : []) {
    const role = raw.role === 'assistant' ? 'assistant' : 'user';
    const content = raw.content;
    if (typeof content === 'string') {
      messages.push({ role, content });
      continue;
    }
    const blocks = Array.isArray(content) ? (content as Block[]) : [];
    if (role === 'assistant') {
      const calls: OllamaToolCall[] = [];
      for (const b of blocks) {
        if (b.type !== 'tool_use') continue;
        toolNames.set(String(b.id), String(b.name));
        calls.push({ function: { name: String(b.name), arguments: (b.input as Record<string, unknown>) ?? {} } });
      }
      messages.push({ role: 'assistant', content: textOf(blocks), ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    const results = blocks.filter((b) => b.type === 'tool_result');
    for (const r of results) {
      const name = toolNames.get(String(r.tool_use_id)) ?? 'tool';
      messages.push({ role: 'tool', tool_name: name, content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content ?? '') });
    }
    const text = textOf(blocks);
    if (text || results.length === 0) messages.push({ role: 'user', content: text });
  }

  const tools = Array.isArray(body.tools)
    ? (body.tools as Block[]).map((t) => ({
        type: 'function' as const,
        function: { name: String(t.name), description: String(t.description ?? ''), parameters: t.input_schema ?? { type: 'object', properties: {} } },
      }))
    : undefined;

  return {
    model: String(body.model),
    messages,
    ...(tools && tools.length ? { tools } : {}),
    stream: true,
    options: { num_ctx: numCtx, ...(typeof body.max_tokens === 'number' ? { num_predict: body.max_tokens } : {}) },
  };
}

class OllamaStream implements LlmStream {
  private readonly events: unknown[] = [];
  private waiters: Array<() => void> = [];
  private finished = false;
  private failure: unknown = null;
  private result: Promise<LlmMessage> | null = null;
  private readonly controller = new AbortController();

  constructor(
    private readonly opts: OllamaOptions,
    private readonly body: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    if (signal) {
      if (signal.aborted) this.controller.abort();
      else signal.addEventListener('abort', () => this.controller.abort(), { once: true });
    }
  }

  private start(): Promise<LlmMessage> {
    if (!this.result) {
      this.result = this.run();
      this.result.catch(() => undefined);
    }
    return this.result;
  }

  private wake(): void {
    const waiting = this.waiters;
    this.waiters = [];
    for (const w of waiting) w();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
    void this.start();
    let i = 0;
    for (;;) {
      if (i < this.events.length) {
        yield this.events[i];
        i += 1;
        continue;
      }
      if (this.finished) {
        if (this.failure) throw this.failure;
        return;
      }
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  finalMessage(): Promise<LlmMessage> {
    return this.start();
  }

  abort(): void {
    this.controller.abort();
  }

  private async run(): Promise<LlmMessage> {
    const base = this.opts.baseUrl.replace(/\/+$/, '');
    const request = toOllamaRequest(this.body, this.opts.numCtx);
    const doFetch = this.opts.fetchImpl ?? fetch;
    try {
      let res: Response;
      try {
        res = await doFetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal: this.controller.signal,
        });
      } catch (error) {
        if (this.controller.signal.aborted) throw error;
        throw new OllamaError(String(error), null, `Couldn't reach Ollama at ${base}. Open the Ollama app (or run "ollama serve") and ask again.`);
      }
      if (!res.ok || !res.body) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        if (res.status === 404 || /not found|pull/i.test(detail)) {
          throw new OllamaError(detail, res.status, `The model "${request.model}" isn't installed in Ollama. Run: ollama pull ${request.model}`);
        }
        if (/tool/i.test(detail) && /support/i.test(detail)) {
          throw new OllamaError(detail, res.status, `"${request.model}" doesn't support tool calling, which the advisor needs. Set OLLAMA_MODEL to a tool-capable model such as qwen3:8b.`);
        }
        throw new OllamaError(detail, res.status, `Ollama returned an error (${res.status}). ${detail}`.trim());
      }

      let text = '';
      const calls: OllamaToolCall[] = [];
      let doneReason: string | null = null;
      const handle = (line: string) => {
        if (!line.trim()) return;
        const chunk = JSON.parse(line) as { message?: { content?: string; tool_calls?: OllamaToolCall[] }; done?: boolean; done_reason?: string; error?: string };
        if (chunk.error) throw new OllamaError(chunk.error, null, `Ollama stopped with an error: ${chunk.error}`);
        const delta = chunk.message?.content ?? '';
        if (delta) {
          text += delta;
          this.events.push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta } });
          this.wake();
        }
        if (chunk.message?.tool_calls?.length) calls.push(...chunk.message.tool_calls);
        if (chunk.done) doneReason = chunk.done_reason ?? 'stop';
      };

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          handle(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      }
      handle(buffer);

      const content: LlmContentBlock[] = [];
      if (text) content.push({ type: 'text', text });
      calls.forEach((c, i) => {
        let input: unknown = c.function.arguments;
        if (typeof input === 'string') {
          try {
            input = JSON.parse(input);
          } catch {
            input = {};
          }
        }
        content.push({ type: 'tool_use', id: `ollama_${Date.now().toString(36)}_${i}`, name: c.function.name, input: input ?? {} });
      });
      const stop_reason = calls.length ? 'tool_use' : doneReason === 'length' ? 'max_tokens' : 'end_turn';
      return { content, stop_reason };
    } catch (error) {
      this.failure = error;
      throw error;
    } finally {
      this.finished = true;
      this.wake();
    }
  }
}

export function createOllamaClient(opts: OllamaOptions): AnthropicLike {
  return { messages: { stream: (body, options) => new OllamaStream(opts, body, options?.signal) } };
}
