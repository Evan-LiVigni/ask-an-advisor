/**
 * Builds the search index from the scraper's saved pages. Run it with `npm run search:index`
 * (scripts/build-search-index.ts). Safe to run while the scraper is still going: it indexes the
 * pages saved so far, and the next run reuses every passage it already embedded.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chunkPage, findBoilerplate, parsePageFile, removeLines, type PageChunk, type ScrapedPage } from '@/features/website-search/chunk';
import { documentPrefix, EmbedError, type EmbedFn } from '@/features/website-search/embed';
import { unitVector, type IndexedChunk, type SearchIndexMeta } from '@/features/website-search/search-index';
import { readSearchIndex, writeSearchIndex } from '@/features/website-search/store';
import { siteOf, sourceWeight } from '@/features/website-search/text';

export interface BuildOptions {
  pagesDir: string;
  outDir: string;
  /** Ollama embedding model, or null to build a keyword-only index. */
  embedModel: string | null;
  embed: EmbedFn | null;
  batchSize?: number;
  log?: (message: string) => void;
}

export interface BuildReport {
  pages: number;
  unreadableFiles: number;
  chunks: number;
  reused: number;
  embedded: number;
  /** Why meaning search is off or incomplete, if it is. */
  embedProblem: string | null;
  meta: SearchIndexMeta;
}

export const embeddingInput = (c: PageChunk, model: string): string =>
  `${documentPrefix(model)}${c.title}${c.section ? ` > ${c.section}` : ''}\n${c.text}`;

const fingerprint = (c: PageChunk): string => createHash('sha1').update(`${c.url}\n${c.title}\n${c.section}\n${c.text}`).digest('hex').slice(0, 20);

export function readPages(pagesDir: string): { pages: ScrapedPage[]; unreadable: number } {
  if (!existsSync(pagesDir)) {
    throw new Error(`No scraped pages yet: ${pagesDir} doesn't exist. Run pipeline/website-search/00_scrape_site.ipynb first.`);
  }
  const pages: ScrapedPage[] = [];
  let unreadable = 0;
  for (const name of readdirSync(pagesDir).filter((f) => f.toLowerCase().endsWith('.txt')).sort()) {
    let page: ScrapedPage | null = null;
    try {
      page = parsePageFile(readFileSync(path.join(pagesDir, name), 'utf8'));
    } catch {
      page = null; // a file the scraper is still writing
    }
    if (page) pages.push(page);
    else unreadable += 1;
  }
  return { pages, unreadable };
}

/** Splits every page into passages, dropping repeated menu lines and passages seen on another page. */
export function chunkPages(pages: ScrapedPage[]): IndexedChunk[] {
  // Official sources first, so when two pages share a passage the better source keeps it.
  const ordered = [...pages].sort((a, b) => sourceWeight(b.url) - sourceWeight(a.url) || a.url.localeCompare(b.url));
  const boilerplate = findBoilerplate(ordered);
  const seen = new Set<string>();
  const chunks: IndexedChunk[] = [];
  for (const page of ordered) {
    for (const c of chunkPage(removeLines(page, boilerplate.get(siteOf(page.url))))) {
      const key = c.text.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seen.has(key)) continue;
      seen.add(key);
      chunks.push({ ...c, hash: fingerprint(c) });
    }
  }
  return chunks;
}

export async function buildSearchIndex(opts: BuildOptions): Promise<BuildReport> {
  const log = opts.log ?? (() => {});
  const { pages, unreadable } = readPages(opts.pagesDir);
  if (!pages.length) throw new Error(`No saved pages in ${opts.pagesDir} yet. Let the scraper run for a few minutes and try again.`);
  const chunks = chunkPages(pages);
  log(`Read ${pages.length.toLocaleString()} pages and split them into ${chunks.length.toLocaleString()} passages.`);

  // Reuse embeddings from the last build for passages that haven't changed.
  const rows: Array<Float32Array | null> = chunks.map(() => null);
  let dims = 0;
  let reused = 0;
  const model = opts.embed ? opts.embedModel : null;
  if (model) {
    const previous = readSearchIndex(opts.outDir);
    if (previous?.vectors && previous.meta.embedModel === model) {
      dims = previous.meta.dims;
      const byHash = new Map<string, number>(previous.chunks.map((c, i) => [c.hash, i]));
      chunks.forEach((c, i) => {
        const j = byHash.get(c.hash);
        if (j === undefined) return;
        const row = previous.vectors!.subarray(j * dims, (j + 1) * dims);
        if (row.some((v) => v !== 0)) {
          rows[i] = Float32Array.from(row);
          reused += 1;
        }
      });
    }
  }

  let embedded = 0;
  let embedProblem: string | null = opts.embed ? null : 'built with --no-embed';
  if (model && opts.embed) {
    const todo = rows.flatMap((r, i) => (r ? [] : [i]));
    if (todo.length) log(`Embedding ${todo.length.toLocaleString()} new passages with ${model}${reused ? ` (reusing ${reused.toLocaleString()})` : ''}...`);
    const size = opts.batchSize ?? 32;
    let lastLog = Date.now();
    for (let start = 0; start < todo.length; start += size) {
      const ids = todo.slice(start, start + size);
      try {
        const out = await opts.embed(ids.map((i) => embeddingInput(chunks[i], model)));
        dims = out[0].length; // rows of another size (a different model) are dropped below and redone next build
        out.forEach((v, k) => {
          rows[ids[k]] = unitVector(v);
        });
        embedded += ids.length;
      } catch (error) {
        embedProblem = error instanceof EmbedError ? error.hint : error instanceof Error ? error.message : String(error);
        break;
      }
      if (Date.now() - lastLog > 10_000 || start + size >= todo.length) {
        log(`  ${Math.min(start + size, todo.length).toLocaleString()} of ${todo.length.toLocaleString()} embedded`);
        lastLog = Date.now();
      }
    }
  }

  const hasVectors = rows.some(Boolean) && dims > 0;
  let vectors: Float32Array | null = null;
  if (hasVectors) {
    vectors = new Float32Array(chunks.length * dims);
    rows.forEach((row, i) => {
      if (row && row.length === dims) vectors!.set(row, i * dims);
    });
  }
  const meta: SearchIndexMeta = {
    version: 1,
    builtAt: new Date().toISOString(),
    pages: pages.length,
    chunks: chunks.length,
    embedModel: hasVectors ? model : null,
    dims: hasVectors ? dims : 0,
  };
  writeSearchIndex(opts.outDir, meta, chunks, vectors);
  return { pages: pages.length, unreadableFiles: unreadable, chunks: chunks.length, reused, embedded, embedProblem, meta };
}
