/**
 * Embeddings from Ollama's /api/embed. An embedding is a list of numbers that places a passage by
 * meaning, so passages about the same thing land close together even when the words differ.
 */

export interface EmbedOptions {
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Give up after this long (the first call can be slow while Ollama loads the model). */
  timeoutMs?: number;
}

export type EmbedFn = (texts: string[]) => Promise<number[][]>;

export class EmbedError extends Error {
  constructor(
    message: string,
    /** What to tell the person running the app. */
    readonly hint: string,
  ) {
    super(message);
    this.name = 'EmbedError';
  }
}

/** nomic-embed-text was trained with these labels and searches better with them. */
export const documentPrefix = (model: string): string => (/nomic/i.test(model) ? 'search_document: ' : '');
export const queryPrefix = (model: string): string => (/nomic/i.test(model) ? 'search_query: ' : '');

export async function embedTexts(texts: string[], opts: EmbedOptions): Promise<number[][]> {
  if (!texts.length) return [];
  const base = opts.baseUrl.replace(/\/+$/, '');
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(`${base}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: opts.model, input: texts, truncate: true }),
      signal,
    });
  } catch (error) {
    if (timeout.aborted) throw new EmbedError(String(error), `Ollama took too long to embed text with "${opts.model}".`);
    throw new EmbedError(String(error), `Couldn't reach Ollama at ${base}. Open the Ollama app (or run "ollama serve").`);
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    if (res.status === 404 || /not found|pull/i.test(detail)) {
      throw new EmbedError(detail, `The embedding model "${opts.model}" isn't installed. Run: ollama pull ${opts.model}`);
    }
    throw new EmbedError(detail, `Ollama returned an error (${res.status}) while embedding. ${detail}`.trim());
  }
  const body = (await res.json()) as { embeddings?: unknown };
  const out = Array.isArray(body.embeddings) ? (body.embeddings as number[][]) : [];
  if (out.length !== texts.length || out.some((v) => !Array.isArray(v) || !v.length)) {
    throw new EmbedError('bad response', `Ollama's reply didn't contain one embedding per passage. Is "${opts.model}" an embedding model?`);
  }
  return out;
}
