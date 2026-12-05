/**
 * Live search used by the chat. Loads the index once and reloads it when `npm run search:index`
 * writes a new one, so rebuilding while the app runs needs no restart.
 */
import { statSync } from 'node:fs';
import path from 'node:path';
import { embedTexts, queryPrefix } from '@/features/website-search/embed';
import { rankChunks, unitVector, type SearchHit, type SearchIndex } from '@/features/website-search/search-index';
import { readSearchIndex, searchConfig } from '@/features/website-search/store';

let cached: { dir: string; stamp: number; index: SearchIndex } | null = null;
/** After Ollama fails to embed a question, skip meaning search for a minute instead of waiting each time. */
let embedPausedUntil = 0;

export function getSearchIndex(dir: string): SearchIndex | null {
  let stamp: number;
  try {
    stamp = statSync(path.join(dir, 'meta.json')).mtimeMs;
  } catch {
    return null;
  }
  if (cached && cached.dir === dir && cached.stamp === stamp) return cached.index;
  try {
    const index = readSearchIndex(dir);
    cached = index ? { dir, stamp, index } : null;
    return index;
  } catch {
    return cached?.dir === dir ? cached.index : null; // caught mid-rebuild; keep the last good one
  }
}

export interface PageSearchOptions {
  limit: number;
  signal?: AbortSignal;
  /** Overrides for tests. */
  dir?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface PageSearchResult {
  hits: SearchHit[];
  /** False when only keyword search ran (no embeddings, or Ollama didn't answer). */
  meaningSearch: boolean;
  builtAt: string;
}

/** Returns null when no index has been built yet. */
export async function searchPages(query: string, opts: PageSearchOptions): Promise<PageSearchResult | null> {
  const config = searchConfig();
  const index = getSearchIndex(opts.dir ?? config.indexDir);
  if (!index) return null;
  let queryVector: Float32Array | null = null;
  const model = index.meta.embedModel;
  if (index.vectors && model && Date.now() >= embedPausedUntil) {
    try {
      const [v] = await embedTexts([queryPrefix(model) + query], {
        baseUrl: opts.baseUrl ?? config.ollamaBaseUrl,
        model,
        signal: opts.signal,
        fetchImpl: opts.fetchImpl,
        timeoutMs: 20_000,
      });
      if (v.length === index.meta.dims) queryVector = unitVector(v);
    } catch {
      if (!opts.signal?.aborted) embedPausedUntil = Date.now() + 60_000;
    }
  }
  return { hits: rankChunks(index, query, queryVector, { limit: opts.limit }), meaningSearch: Boolean(queryVector), builtAt: index.meta.builtAt };
}

/** For tests: forget the loaded index and any Ollama pause. */
export function resetSearchCache(): void {
  cached = null;
  embedPausedUntil = 0;
}
