/**
 * Where the index lives and how it's saved. Three files in pipeline/website-search/outputs/search-index/
 * (git ignores them; each teammate builds their own with `npm run search:index`):
 *   meta.json    what's in the index; written last, so the app reloads when it changes
 *   chunks.json  every passage with its link, title, headings and scrape date
 *   vectors.f32  the passages' embeddings as raw 32-bit numbers (missing for a keyword-only index)
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSearchIndex, type IndexedChunk, type SearchIndex, type SearchIndexMeta } from '@/features/website-search/search-index';

export interface SearchConfig {
  indexDir: string;
  pagesDir: string;
  embedModel: string;
  ollamaBaseUrl: string;
}

export function searchConfig(): SearchConfig {
  const root = process.cwd();
  return {
    indexDir: process.env.SEARCH_INDEX_DIR?.trim() || path.join(root, 'pipeline', 'website-search', 'outputs', 'search-index'),
    pagesDir: process.env.SCRAPED_PAGES_DIR?.trim() || path.join(root, 'pipeline', 'website-search', 'data', 'policy_docs'),
    embedModel: process.env.EMBED_MODEL?.trim() || 'nomic-embed-text',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL?.trim() || 'http://localhost:11434',
  };
}

export function readSearchIndex(dir: string): SearchIndex | null {
  const metaPath = path.join(dir, 'meta.json');
  const chunksPath = path.join(dir, 'chunks.json');
  if (!existsSync(metaPath) || !existsSync(chunksPath)) return null;
  const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as SearchIndexMeta;
  const chunks = JSON.parse(readFileSync(chunksPath, 'utf8')) as IndexedChunk[];
  let vectors: Float32Array | null = null;
  const vectorsPath = path.join(dir, 'vectors.f32');
  if (meta.embedModel && meta.dims > 0 && existsSync(vectorsPath)) {
    const buf = readFileSync(vectorsPath);
    vectors = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return createSearchIndex(meta, chunks, vectors);
}

export function writeSearchIndex(dir: string, meta: SearchIndexMeta, chunks: IndexedChunk[], vectors: Float32Array | null): void {
  mkdirSync(dir, { recursive: true });
  const put = (name: string, data: string | Buffer) => {
    const tmp = path.join(dir, `${name}.tmp`);
    writeFileSync(tmp, data);
    renameSync(tmp, path.join(dir, name));
  };
  put('chunks.json', JSON.stringify(chunks));
  if (vectors) put('vectors.f32', Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength));
  put('meta.json', JSON.stringify(meta, null, 2));
}
