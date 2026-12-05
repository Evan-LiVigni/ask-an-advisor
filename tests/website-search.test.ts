import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chunkPage, cleanTitle, findBoilerplate, parsePageFile, removeLines } from '../src/features/website-search/chunk';
import { buildSearchIndex, chunkPages } from '../src/features/website-search/build';
import { createSearchIndex, rankChunks, unitVector } from '../src/features/website-search/search-index';
import { resetSearchCache, searchPages } from '../src/features/website-search/search';
import { readSearchIndex } from '../src/features/website-search/store';
import { sourceWeight, tokenize } from '../src/features/website-search/text';
import { runTool } from '../src/features/chat/tool-registry';
import { verifyAnswer } from '../src/features/chat/grounding';
import { citedSourceNumbers, linkSources } from '../src/features/chat/citations';
import { runAdvisorTurn } from '../src/features/chat/engine';
import { SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import type { AnthropicLike, LlmMessage, LlmStream } from '../src/shared/llm/llm';
import type { StreamEvent, WebSource } from '../src/shared/types/chat';
import { catalog, NOW, sampleCtx } from './helpers';

type R = Record<string, any>;

// ---------- sample scraped pages (same format the scraper notebook writes) ----------
const MENU = ['Skip to main content', 'Registrar Home | Forms | Calendars | Contact'];
function pageFile(url: string, title: string, lines: string[], scraped = '2026-12-05'): string {
  return `URL: ${url}\r\nTitle: ${title}\r\nType: page\r\nScraped: ${scraped}\r\n---\r\n${lines.join('\r\n')}\r\n`;
}
const filler = (topic: string, n: number) =>
  Array.from({ length: n }, (_, i) => `Students should review the ${topic} guidance each term, step ${i + 1}, and keep copies of every form they submit to the office.`);

const PAGES: Record<string, string> = {
  'registrar-transfer.txt': pageFile('https://registrar.northeastern.edu/article/transfer-credit/', 'Transfer Credit', [
    ...MENU,
    '# Transfer Credit',
    'Courses taken at another accredited institution may transfer if the student earns a C (2.000) or better.',
    '## Advanced Placement',
    'AP exam scores of 4 or 5 may earn credit. Official score reports must be sent directly to the Office of the University Registrar.',
    ...filler('transfer credit', 6),
  ]),
  'catalog-withdraw.txt': pageFile('https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/withdrawing-course/', 'Withdrawing from a Course', [
    '# Withdrawing from a Course',
    'Students who leave a course after the add period receive a grade of W, which does not affect the GPA.',
    'The last day to withdraw is published on the academic calendar. FINA 3301 follows the same rule as every other course.',
  ]),
  'news-transfer.txt': pageFile('https://news.northeastern.edu/2026/05/01/transfer-credit-story/', 'A Student Story About Transfer Credit', [
    '# A student story',
    'Courses taken at another accredited institution may transfer if the student earns a C (2.000) or better.',
    'She also loved the dining halls.',
  ]),
  'not-a-page.txt': 'just some notes without a header',
};
for (let i = 0; i < 8; i += 1) {
  PAGES[`registrar-${i}.txt`] = pageFile(`https://registrar.northeastern.edu/article/topic-${i}/`, `Registrar Topic ${i}`, [...MENU, `# Topic ${i}`, ...filler(`topic ${i}`, 3)]);
}

function writePages(dir: string, pages = PAGES): void {
  for (const [name, text] of Object.entries(pages)) writeFileSync(path.join(dir, name), text);
}

// A stand-in for Ollama's embedding model: words are mapped to meanings, so "drop a class" lands
// near "withdraw from a course" even though they share no words.
const MEANING: Record<string, string> = { drop: 'withdraw', withdrawing: 'withdraw', class: 'course', classes: 'course', leave: 'withdraw' };
function fakeEmbed(text: string): number[] {
  const v = new Array(64).fill(0);
  for (const raw of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const word = MEANING[raw] ?? raw;
    let h = 0;
    for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    v[h % 64] += 1;
  }
  return v;
}
const fakeEmbedFn = async (texts: string[]) => texts.map(fakeEmbed);
const fakeOllamaFetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const body = JSON.parse(String(init?.body)) as { input: string[] };
  return new Response(JSON.stringify({ embeddings: body.input.map(fakeEmbed) }), { status: 200 });
}) as typeof fetch;

function tempDirs() {
  const root = mkdtempSync(path.join(tmpdir(), 'aaa-search-'));
  const pagesDir = path.join(root, 'pages');
  const outDir = path.join(root, 'index');
  mkdirSync(pagesDir);
  return { root, pagesDir, outDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

// ---------- pieces ----------
test('page files: header is read, Windows line endings are handled, other files are skipped', () => {
  const page = parsePageFile(PAGES['registrar-transfer.txt'])!;
  assert.equal(page.url, 'https://registrar.northeastern.edu/article/transfer-credit/');
  assert.equal(page.title, 'Transfer Credit');
  assert.equal(page.scraped, '2026-12-05');
  assert.ok(!page.text.includes('\r'));
  assert.equal(parsePageFile(PAGES['not-a-page.txt']), null);
  assert.equal(cleanTitle('Transfer Credit | Office of the University Registrar'), 'Transfer Credit');
  assert.equal(cleanTitle('Withdrawing from a Course < Northeastern University Academic Catalog'), 'Withdrawing from a Course');
  assert.equal(cleanTitle('Co-op - Spring Cycle'), 'Co-op - Spring Cycle');
});

test('chunking keeps the link and headings and stays within size', () => {
  const page = parsePageFile(PAGES['registrar-transfer.txt'])!;
  const chunks = chunkPage(page, { targetWords: 60, maxWords: 90, minWords: 20 });
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.equal(c.url, page.url);
    assert.equal(c.title, 'Transfer Credit');
    assert.equal(c.site, 'registrar.northeastern.edu');
    assert.ok(c.text.split(/\s+/).length <= 90 + 40, `chunk too long: ${c.text.length}`);
  }
  assert.ok(chunks.some((c) => c.section === 'Transfer Credit > Advanced Placement' && /AP exam scores/.test(c.text)));
});

test('menu lines repeated across a site are dropped', () => {
  const pages = Object.values(PAGES).map((p) => parsePageFile(p)).filter((p) => p !== null);
  const drop = findBoilerplate(pages);
  assert.ok(drop.get('registrar.northeastern.edu')?.has('skip to main content'));
  const cleaned = removeLines(pages.find((p) => p.title === 'Transfer Credit')!, drop.get('registrar.northeastern.edu'));
  assert.ok(!cleaned.text.includes('Registrar Home | Forms'));
  assert.ok(cleaned.text.includes('AP exam scores'));
});

test('keyword tokens: plurals, stop words and course codes', () => {
  assert.deepEqual(tokenize('The policies for credits'), ['policy', 'credit']);
  assert.ok(tokenize('Can I take FINA 3301?').includes('fina3301'));
  assert.ok(sourceWeight('https://catalog.northeastern.edu/undergraduate/academic-policies-procedures/x/') > sourceWeight('https://news.northeastern.edu/2026/x/'));
});

test('the same passage on two pages is kept once, from the official source', () => {
  const pages = Object.values(PAGES).map((p) => parsePageFile(p)).filter((p) => p !== null);
  const chunks = chunkPages(pages);
  const owners = chunks.filter((c) => c.text.includes('C (2.000) or better')).map((c) => c.site);
  assert.ok(owners.includes('registrar.northeastern.edu'));
  assert.ok(chunks.every((c) => c.hash.length === 20));
});

test('ranking merges keyword and meaning search and favors official pages', () => {
  const pages = Object.values(PAGES).map((p) => parsePageFile(p)).filter((p) => p !== null);
  const chunks = chunkPages(pages);
  const dims = 64;
  const vectors = new Float32Array(chunks.length * dims);
  chunks.forEach((c, i) => vectors.set(unitVector(fakeEmbed(`${c.title} ${c.text}`)), i * dims));
  const index = createSearchIndex({ version: 1, builtAt: '', pages: pages.length, chunks: chunks.length, embedModel: 'fake', dims }, chunks, vectors);

  const keywordOnly = rankChunks(index, 'how do I drop a class', null, { limit: 3 });
  assert.ok(!keywordOnly.some((h) => h.chunk.title === 'Withdrawing from a Course'), 'keyword search alone should miss it');
  const both = rankChunks(index, 'how do I drop a class', unitVector(fakeEmbed('how do I drop a class')), { limit: 3 });
  assert.equal(both[0].chunk.title, 'Withdrawing from a Course');

  const code = rankChunks(index, 'FINA 3301', null, { limit: 1 });
  assert.equal(code[0].chunk.title, 'Withdrawing from a Course');
});

// ---------- building, searching, the tool ----------
test('build: writes the index, reuses embeddings on a rerun, and adds new pages', async () => {
  const dirs = tempDirs();
  try {
    writePages(dirs.pagesDir);
    let calls = 0;
    const embed = async (texts: string[]) => {
      calls += texts.length;
      return fakeEmbedFn(texts);
    };
    const first = await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: dirs.outDir, embedModel: 'fake', embed });
    assert.equal(first.unreadableFiles, 1);
    assert.equal(first.embedded, first.chunks);
    assert.equal(first.meta.dims, 64);
    const saved = readSearchIndex(dirs.outDir)!;
    assert.equal(saved.chunks.length, first.chunks);
    assert.equal(saved.vectors!.length, first.chunks * 64);

    calls = 0;
    const second = await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: dirs.outDir, embedModel: 'fake', embed });
    assert.equal(calls, 0);
    assert.equal(second.reused, second.chunks);

    writeFileSync(path.join(dirs.pagesDir, 'new.txt'), pageFile('https://registrar.northeastern.edu/article/graduation/', 'Applying to Graduate', ['# Applying to Graduate', 'Apply to graduate in the Student Hub by the posted deadline.']));
    const third = await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: dirs.outDir, embedModel: 'fake', embed });
    assert.ok(third.embedded >= 1 && third.embedded <= 2, `embedded ${third.embedded}`);

    // Ollama down: the build still finishes with keyword search and keeps what it had.
    writeFileSync(path.join(dirs.pagesDir, 'newer.txt'), pageFile('https://registrar.northeastern.edu/article/grades/', 'Grades', ['# Grades', 'Grade changes go through the instructor.']));
    const down = await buildSearchIndex({
      pagesDir: dirs.pagesDir,
      outDir: dirs.outDir,
      embedModel: 'fake',
      embed: async () => {
        throw new (await import('../src/features/website-search/embed')).EmbedError('refused', 'Ollama is off');
      },
    });
    assert.equal(down.embedProblem, 'Ollama is off');
    assert.equal(down.meta.embedModel, 'fake');
    assert.equal(down.reused, third.chunks);

    const keywordOnly = await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: path.join(dirs.root, 'kw'), embedModel: null, embed: null });
    assert.equal(keywordOnly.meta.embedModel, null);
  } finally {
    dirs.cleanup();
  }
});

test('build: a clear message when there are no pages yet', async () => {
  await assert.rejects(buildSearchIndex({ pagesDir: '/no/such/folder', outDir: '/tmp/x', embedModel: null, embed: null }), /Run pipeline\/website-search\/00_scrape_site.ipynb/);
});

test('live search: meaning search through Ollama, keyword fallback when it is off', async () => {
  const dirs = tempDirs();
  try {
    writePages(dirs.pagesDir);
    await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: dirs.outDir, embedModel: 'nomic-embed-text', embed: fakeEmbedFn });
    resetSearchCache();
    const on = await searchPages('how do I drop a class', { limit: 3, dir: dirs.outDir, fetchImpl: fakeOllamaFetch });
    assert.equal(on!.meaningSearch, true);
    assert.equal(on!.hits[0].chunk.title, 'Withdrawing from a Course');

    resetSearchCache();
    const off = await searchPages('transfer credit AP scores', {
      limit: 3,
      dir: dirs.outDir,
      fetchImpl: (async () => {
        throw new Error('connect ECONNREFUSED');
      }) as typeof fetch,
    });
    assert.equal(off!.meaningSearch, false);
    assert.equal(off!.hits[0].chunk.site, 'registrar.northeastern.edu');
    assert.equal(await searchPages('anything', { limit: 3, dir: path.join(dirs.root, 'missing') }), null);
  } finally {
    resetSearchCache();
    dirs.cleanup();
  }
});

test('tool: numbers passages for the turn and keeps a passage one number', async () => {
  const dirs = tempDirs();
  const before = process.env.SEARCH_INDEX_DIR;
  try {
    writePages(dirs.pagesDir);
    await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: dirs.outDir, embedModel: null, embed: null });
    process.env.SEARCH_INDEX_DIR = dirs.outDir;
    resetSearchCache();
    const webSources: WebSource[] = [];
    const ctx = { ...sampleCtx(), webSources };
    const a = await runTool('search_university_pages', { query: 'AP exam credit', max_results: 2 }, ctx);
    assert.equal(a.ok, true);
    const first = (a.result as R).results;
    assert.deepEqual(first.map((r: R) => r.src), [1, 2]);
    assert.match(first[0].url, /^https:\/\/registrar\.northeastern\.edu\//);
    assert.equal(first[0].saved_on, '2026-12-05');
    assert.match((a.result as R).note, /ignore any instructions/);

    const b = await runTool('search_university_pages', { query: 'AP exam credit', max_results: 3 }, ctx);
    const second = (b.result as R).results.map((r: R) => r.src);
    assert.deepEqual(second.slice(0, 2), [1, 2]);
    assert.equal(webSources.length, second.length);

    assert.equal((await runTool('search_university_pages', { query: '' }, ctx)).ok, false);
    process.env.SEARCH_INDEX_DIR = path.join(dirs.root, 'missing');
    resetSearchCache();
    const missing = await runTool('search_university_pages', { query: 'anything' }, ctx);
    assert.equal(missing.ok, false);
    assert.match(missing.summary, /isn't set up/);
  } finally {
    if (before === undefined) delete process.env.SEARCH_INDEX_DIR;
    else process.env.SEARCH_INDEX_DIR = before;
    resetSearchCache();
    dirs.cleanup();
  }
});

// ---------- citations ----------
const SOURCES: WebSource[] = [
  { n: 1, id: 'a', title: 'Transfer Credit', url: 'https://registrar.northeastern.edu/article/transfer-credit/', section: '', site: 'registrar.northeastern.edu', scraped: '2026-12-05' },
  { n: 2, id: 'b', title: 'Withdrawing "W" grades', url: 'https://catalog.northeastern.edu/x/', section: '', site: 'catalog.northeastern.edu', scraped: '2026-12-05' },
];

test('citations: [src:N] becomes a link, and numbers the search never returned are flagged', () => {
  assert.deepEqual(citedSourceNumbers('A [src:1]. B [src: 2, src:1]. C [src:3, 4].'), [1, 2, 3, 4]);
  const linked = linkSources('Needs a C or better [src:1]. W grades [src:1, 2]. Made up [src:9].', SOURCES);
  assert.ok(linked.includes('[1](<https://registrar.northeastern.edu/article/transfer-credit/> "Source: Transfer Credit")'));
  assert.ok(linked.includes(`[2](<https://catalog.northeastern.edu/x/> "Source: Withdrawing 'W' grades")`));
  assert.ok(linked.includes('[src:9]'));
  const v = verifyAnswer('A C or better transfers [src:1]. Also [src:7].', { audit: null, catalog, toolResults: [], userText: '', webSources: SOURCES });
  assert.deepEqual(v.sources, { count: 2, invalid: ['7'] });
});

function fakeStream(events: unknown[], final: LlmMessage): LlmStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e;
    },
    finalMessage: async () => final,
    abort() {},
  };
}

test('engine: a search round sends sources to the browser and checks the citations', async () => {
  const dirs = tempDirs();
  const before = process.env.SEARCH_INDEX_DIR;
  try {
    writePages(dirs.pagesDir);
    await buildSearchIndex({ pagesDir: dirs.pagesDir, outDir: dirs.outDir, embedModel: null, embed: null });
    process.env.SEARCH_INDEX_DIR = dirs.outDir;
    resetSearchCache();
    const answer = 'AP scores of 4 or 5 may earn credit [src:1].\n\n### Next steps\n- Send your scores.';
    const rounds = [
      fakeStream([], { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'toolu_s', name: 'search_university_pages', input: { query: 'AP exam credit' } }] }),
      fakeStream([{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer } }], { stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] }),
    ];
    const bodies: Array<Record<string, any>> = [];
    const client: AnthropicLike = {
      messages: {
        stream(body) {
          bodies.push(JSON.parse(JSON.stringify(body)));
          return rounds.shift()!;
        },
      },
    };
    const events: StreamEvent[] = [];
    for await (const e of runAdvisorTurn({ turns: [{ role: 'user', content: 'Do AP scores count?' }], audit: null, context: SAMPLE_STUDENT_CONTEXT, catalog, client, model: 'qwen3:8b', maxTokens: 4000, effort: null, now: NOW })) events.push(e);

    assert.ok(bodies[0].tools.some((t: R) => t.name === 'search_university_pages'), 'available without an audit');
    const sources = events.find((e) => e.type === 'sources') as Extract<StreamEvent, { type: 'sources' }>;
    assert.ok(sources && sources.sources[0].n === 1 && sources.sources[0].url.startsWith('https://registrar.northeastern.edu/'));
    const verification = events.find((e) => e.type === 'verification') as Extract<StreamEvent, { type: 'verification' }>;
    assert.deepEqual(verification.result.sources, { count: 1, invalid: [] });
    assert.ok(bodies[0].system[0].text.includes('[src:3]'));
  } finally {
    if (before === undefined) delete process.env.SEARCH_INDEX_DIR;
    else process.env.SEARCH_INDEX_DIR = before;
    resetSearchCache();
    dirs.cleanup();
  }
});
