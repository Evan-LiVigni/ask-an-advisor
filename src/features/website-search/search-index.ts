/**
 * The search index and the ranking, with no file or network access so tests can build one in memory.
 *
 * Two searches run side by side and their rankings are merged:
 * - keyword search (BM25, the classic search-engine formula) catches exact words and course codes;
 * - meaning search compares embeddings, lists of numbers from an Ollama model that place passages
 *   with similar meaning close together, so "drop a class" also finds "withdraw from a course".
 * If there are no embeddings (Ollama off, or the index was built with --no-embed) keyword search
 * runs alone.
 */
import { sourceWeight, tokenize } from '@/features/website-search/text';
import type { PageChunk } from '@/features/website-search/chunk';

export interface IndexedChunk extends PageChunk {
  /** Fingerprint of the text that was embedded; lets a rebuild reuse unchanged passages' numbers. */
  hash: string;
}

export interface SearchIndexMeta {
  version: 1;
  builtAt: string;
  pages: number;
  chunks: number;
  /** Ollama model the embeddings came from, or null for a keyword-only index. */
  embedModel: string | null;
  dims: number;
}

export interface SearchIndex {
  meta: SearchIndexMeta;
  chunks: IndexedChunk[];
  /** chunks.length × dims numbers, each row scaled to length 1. All-zero rows were never embedded. */
  vectors: Float32Array | null;
  keyword: KeywordIndex;
}

export interface SearchHit {
  id: number;
  chunk: IndexedChunk;
  score: number;
}

/** What gets searched for a chunk: the page title and heading path count as part of its text. */
export const searchableText = (c: PageChunk): string => `${c.title}\n${c.section}\n${c.text}`;

export class KeywordIndex {
  private readonly postings = new Map<string, Array<[number, number]>>();
  private readonly lengths: Float64Array;
  private readonly avgLength: number;

  constructor(docs: string[]) {
    this.lengths = new Float64Array(docs.length);
    let total = 0;
    docs.forEach((doc, id) => {
      const tokens = tokenize(doc);
      this.lengths[id] = tokens.length;
      total += tokens.length;
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const [term, n] of tf) {
        const list = this.postings.get(term);
        if (list) list.push([id, n]);
        else this.postings.set(term, [[id, n]]);
      }
    });
    this.avgLength = docs.length ? total / docs.length : 0;
  }

  search(query: string, limit: number): Array<{ id: number; score: number }> {
    const k1 = 1.2;
    const b = 0.75;
    const n = this.lengths.length;
    const scores = new Map<number, number>();
    for (const term of new Set(tokenize(query))) {
      const list = this.postings.get(term);
      if (!list) continue;
      const idf = Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));
      for (const [id, tf] of list) {
        const norm = tf + k1 * (1 - b + (b * this.lengths[id]) / (this.avgLength || 1));
        scores.set(id, (scores.get(id) ?? 0) + (idf * tf * (k1 + 1)) / norm);
      }
    }
    return [...scores].map(([id, score]) => ({ id, score })).sort((x, y) => y.score - x.score).slice(0, limit);
  }
}

export function createSearchIndex(meta: SearchIndexMeta, chunks: IndexedChunk[], vectors: Float32Array | null): SearchIndex {
  const usable = vectors && meta.dims > 0 && vectors.length === chunks.length * meta.dims ? vectors : null;
  return { meta, chunks, vectors: usable, keyword: new KeywordIndex(chunks.map(searchableText)) };
}

/** Scales a vector to length 1 so comparing two is a plain dot product. */
export function unitVector(values: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(values);
  let sum = 0;
  for (const v of out) sum += v * v;
  const len = Math.sqrt(sum);
  if (len > 0) for (let i = 0; i < out.length; i += 1) out[i] /= len;
  return out;
}

export function nearestChunks(index: SearchIndex, query: Float32Array, limit: number): Array<{ id: number; score: number }> {
  const { vectors } = index;
  const dims = index.meta.dims;
  if (!vectors || query.length !== dims) return [];
  const best: Array<{ id: number; score: number }> = [];
  for (let id = 0; id < index.chunks.length; id += 1) {
    let dot = 0;
    const offset = id * dims;
    for (let d = 0; d < dims; d += 1) dot += vectors[offset + d] * query[d];
    if (dot <= 0) continue; // includes rows that were never embedded
    if (best.length < limit || dot > best[best.length - 1].score) {
      best.push({ id, score: dot });
      best.sort((x, y) => y.score - x.score);
      if (best.length > limit) best.pop();
    }
  }
  return best;
}

export interface RankOptions {
  limit: number;
  /** At most this many passages from one page, so one long page can't fill every slot. */
  perPage?: number;
}

/**
 * Merges the keyword and meaning rankings (reciprocal rank fusion: a passage near the top of either
 * list scores well), then favors official sources with sourceWeight.
 */
export function rankChunks(index: SearchIndex, query: string, queryVector: Float32Array | null, opts: RankOptions): SearchHit[] {
  const pool = Math.max(50, opts.limit * 8);
  const lists = [index.keyword.search(query, pool)];
  if (queryVector) lists.push(nearestChunks(index, queryVector, pool));
  const fused = new Map<number, number>();
  for (const list of lists) list.forEach(({ id }, rank) => fused.set(id, (fused.get(id) ?? 0) + 1 / (60 + rank + 1)));

  const ranked = [...fused]
    .map(([id, score]) => ({ id, chunk: index.chunks[id], score: score * sourceWeight(index.chunks[id].url) }))
    .sort((x, y) => y.score - x.score);
  const perPage = opts.perPage ?? 2;
  const used = new Map<string, number>();
  const hits: SearchHit[] = [];
  for (const hit of ranked) {
    const n = used.get(hit.chunk.url) ?? 0;
    if (n >= perPage) continue;
    used.set(hit.chunk.url, n + 1);
    hits.push(hit);
    if (hits.length >= opts.limit) break;
  }
  return hits;
}
