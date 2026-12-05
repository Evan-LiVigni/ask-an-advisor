/**
 * Builds the website search index from the scraper's saved pages.
 *
 *   npm run search:index                       build or update the index
 *   npm run search:index -- --no-embed         keyword search only (no Ollama needed)
 *   npm run search:try -- "how do I drop a class"   search the index from the terminal
 *
 * Safe to run while the scraper is still going. Each run indexes every page saved so far and
 * reuses the embeddings of passages it already did, so reruns are quick. The app picks up a new
 * index on the next question; no restart needed.
 *
 * Settings (optional, in .env.local): EMBED_MODEL (default nomic-embed-text), OLLAMA_BASE_URL,
 * SCRAPED_PAGES_DIR, SEARCH_INDEX_DIR.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildSearchIndex } from '../src/features/website-search/build';
import { embedTexts } from '../src/features/website-search/embed';
import { searchPages } from '../src/features/website-search/search';
import { searchConfig } from '../src/features/website-search/store';

function loadEnvFile(): void {
  const file = path.join(process.cwd(), '.env.local');
  const load = (process as { loadEnvFile?: (p: string) => void }).loadEnvFile;
  if (existsSync(file) && load) load(file);
}

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

async function tryQuery(query: string): Promise<void> {
  const found = await searchPages(query, { limit: 5 });
  if (!found) {
    console.error('No index yet. Run: npm run search:index');
    process.exit(1);
  }
  console.log(`Top passages for "${query}" (${found.meaningSearch ? 'keyword + meaning search' : 'keyword search only'}):\n`);
  if (!found.hits.length) console.log('Nothing matched.');
  found.hits.forEach(({ chunk }, i) => {
    const preview = chunk.text.replace(/\s+/g, ' ').slice(0, 240);
    console.log(`${i + 1}. ${chunk.title}${chunk.section ? ` > ${chunk.section}` : ''}\n   ${chunk.url}\n   ${preview}${chunk.text.length > 240 ? '…' : ''}\n`);
  });
}

async function main(): Promise<void> {
  loadEnvFile();
  const args = process.argv.slice(2);
  const config = searchConfig();

  if (args[0] === '--query') {
    const query = args.slice(1).join(' ').trim();
    if (!query) {
      console.error('Add a question, e.g.  npm run search:try -- "how do I drop a class"');
      process.exit(1);
    }
    await tryQuery(query);
    return;
  }

  const noEmbed = args.includes('--no-embed');
  const pagesDir = path.resolve(argValue(args, '--pages') ?? config.pagesDir);
  const outDir = path.resolve(argValue(args, '--out') ?? config.indexDir);
  const model = config.embedModel;
  console.log(`Pages: ${pagesDir}\nIndex: ${outDir}\n`);

  const started = Date.now();
  const report = await buildSearchIndex({
    pagesDir,
    outDir,
    embedModel: noEmbed ? null : model,
    embed: noEmbed ? null : (texts) => embedTexts(texts, { baseUrl: config.ollamaBaseUrl, model }),
    log: (m) => console.log(m),
  });

  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`\nDone in ${seconds}s: ${report.chunks.toLocaleString()} passages from ${report.pages.toLocaleString()} pages.`);
  if (report.unreadableFiles) console.log(`Skipped ${report.unreadableFiles} file(s) that weren't finished pages yet.`);
  if (report.meta.embedModel) {
    const total = report.reused + report.embedded;
    console.log(`Meaning search: on (${model}). ${total.toLocaleString()} of ${report.chunks.toLocaleString()} passages embedded.`);
  }
  if (report.embedProblem && !noEmbed) {
    console.log(`\nMeaning search ${report.meta.embedModel ? 'is incomplete' : 'is off'}: ${report.embedProblem}`);
    console.log('Keyword search still works. Fix that and rerun to add the rest; finished passages are kept.');
  }
  console.log('\nTry it:  npm run search:try -- "how do I drop a class"');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
