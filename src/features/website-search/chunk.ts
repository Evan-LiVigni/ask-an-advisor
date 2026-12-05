/**
 * Turns the scraper's saved pages into passages ("chunks") of a few paragraphs each.
 *
 * Each page file from pipeline/website-search/00_scrape_site.ipynb starts with a header:
 *   URL: ...  Title: ...  Type: page|pdf  Scraped: 2026-12-05  ---
 * followed by the text, where "# " lines are headings, "- " lines are bullets and " | " joins
 * table cells. Every chunk keeps its page's link, title, heading path and scrape date.
 */
import { countWords, siteOf } from '@/features/website-search/text';

export interface ScrapedPage {
  url: string;
  title: string;
  kind: 'page' | 'pdf';
  scraped: string;
  text: string;
}

export interface PageChunk {
  url: string;
  title: string;
  site: string;
  /** Headings above this passage, e.g. "Transfer Credit > Advanced Placement". */
  section: string;
  scraped: string;
  kind: 'page' | 'pdf';
  text: string;
}

export interface ChunkOptions {
  /** Close a passage at the first line break after this many words. */
  targetWords: number;
  /** Never let a passage grow past this many words. */
  maxWords: number;
  /** A heading starts a new passage only if the current one has at least this many words. */
  minWords: number;
}

export const DEFAULT_CHUNKING: ChunkOptions = { targetWords: 180, maxWords: 320, minWords: 50 };

/** Reads one saved page file. Returns null for files that aren't scraper output. */
export function parsePageFile(raw: string): ScrapedPage | null {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n'); // Windows line endings
  const split = text.indexOf('\n---\n');
  if (split < 0) return null;
  const header = text.slice(0, split);
  const body = text.slice(split + 5).trim();
  const field = (name: string) => header.match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'mi'))?.[1].trim() ?? '';
  const url = field('URL');
  if (!/^https?:\/\//i.test(url) || !body) return null;
  return { url, title: cleanTitle(field('Title')) || url, kind: field('Type') === 'pdf' ? 'pdf' : 'page', scraped: field('Scraped'), text: body };
}

/** "Transfer Credit | Office of the University Registrar" becomes "Transfer Credit". */
export function cleanTitle(title: string): string {
  let t = title.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i += 1) {
    const shorter = t.replace(/\s+[|<\u2013\u2014-]\s+[^|<\u2013\u2014]*\b(Northeastern|University|Registrar|Catalog|College|School)\b[^|<\u2013\u2014]*$/i, '').trim();
    if (shorter === t || shorter.length < 3) break;
    t = shorter;
  }
  return t;
}

const lineKey = (line: string) => line.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Lines that repeat across many pages of the same site (menus, footers, "Skip to content") add
 * nothing to search. Returns, per site, the lines to drop.
 */
export function findBoilerplate(pages: ScrapedPage[], minPages = 8, share = 0.4): Map<string, Set<string>> {
  const bySite = new Map<string, { pages: number; counts: Map<string, number> }>();
  for (const page of pages) {
    const site = siteOf(page.url);
    const entry = bySite.get(site) ?? { pages: 0, counts: new Map<string, number>() };
    entry.pages += 1;
    for (const key of new Set(page.text.split('\n').map(lineKey).filter(Boolean))) entry.counts.set(key, (entry.counts.get(key) ?? 0) + 1);
    bySite.set(site, entry);
  }
  const result = new Map<string, Set<string>>();
  for (const [site, { pages: n, counts }] of bySite) {
    if (n < minPages) continue;
    const limit = Math.max(5, Math.ceil(n * share));
    const drop = new Set([...counts].filter(([, c]) => c >= limit).map(([k]) => k));
    if (drop.size) result.set(site, drop);
  }
  return result;
}

export function removeLines(page: ScrapedPage, drop: Set<string> | undefined): ScrapedPage {
  if (!drop?.size) return page;
  return { ...page, text: page.text.split('\n').filter((l) => !drop.has(lineKey(l))).join('\n') };
}

/** Splits one very long line (a PDF paragraph, a wall of text) at sentence ends. */
function splitLong(line: string, maxWords: number): string[] {
  if (countWords(line) <= maxWords) return [line];
  const sentences = line.match(/[^.!?]+(?:[.!?]+["')\]]*\s*|$)/g) ?? [line];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && countWords(cur) + countWords(s) > maxWords) {
      out.push(cur.trim());
      cur = '';
    }
    if (countWords(s) > maxWords) {
      const words = s.split(/\s+/);
      for (let i = 0; i < words.length; i += maxWords) out.push(words.slice(i, i + maxWords).join(' '));
      continue;
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function chunkPage(page: ScrapedPage, opts: ChunkOptions = DEFAULT_CHUNKING): PageChunk[] {
  const base = { url: page.url, title: page.title, site: siteOf(page.url), scraped: page.scraped, kind: page.kind };
  const chunks: PageChunk[] = [];
  const headings: string[] = [];
  let lines: string[] = [];
  let words = 0;
  let section = '';

  const flush = () => {
    if (words > 0) chunks.push({ ...base, section, text: lines.join('\n') });
    lines = [];
    words = 0;
    section = headings.filter(Boolean).join(' > ');
  };

  for (const raw of page.text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      if (words >= opts.minWords) flush();
      const level = heading[1].length;
      headings.length = level;
      headings[level - 1] = heading[2].trim();
      if (words === 0) section = headings.filter(Boolean).join(' > ');
      lines.push(heading[2].trim());
      words += countWords(heading[2]);
      continue;
    }
    for (const piece of splitLong(line, opts.maxWords)) {
      const n = countWords(piece);
      if (words > 0 && words + n > opts.maxWords) {
        // Carry a short last line into the next passage so an answer split across the break survives.
        const carry = lines.length > 1 && countWords(lines[lines.length - 1]) <= 40 ? lines[lines.length - 1] : null;
        flush();
        if (carry) {
          lines.push(carry);
          words = countWords(carry);
        }
      }
      lines.push(piece);
      words += n;
      if (words >= opts.targetWords) flush();
    }
  }
  flush();

  // Fold a tiny last passage into the one before it.
  if (chunks.length > 1) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    if (countWords(last.text) < opts.minWords && countWords(prev.text) + countWords(last.text) <= opts.maxWords + opts.minWords) {
      chunks.splice(-2, 2, { ...prev, text: `${prev.text}\n${last.text}` });
    }
  }
  return chunks;
}
