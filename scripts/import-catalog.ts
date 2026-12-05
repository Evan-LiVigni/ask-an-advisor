/**
 * Import prerequisites and NUpath attributes for more subjects from the public Northeastern catalog.
 *
 *   npm run import:catalog -- ACCT MGSC STRT INTB ORGB SCHM MISM
 *
 * Writes catalog-data/imported-<subject>.json (undergraduate courses only). The server loads these
 * on startup, so restart `npm run dev` afterward. Check a few entries against the catalog page.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { htmlToText } from '../src/features/degree-audit/parser/extract';
import { IMPORTED_CATALOG_DIR } from '../src/shared/catalog/catalog-loader';
import { parseCatalogText } from '../src/shared/catalog/catalog-text';

async function main(): Promise<void> {
  const subjects = process.argv.slice(2).map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z]{2,4}$/.test(s));
  if (!subjects.length) {
    console.error('Name one or more subject codes, e.g.  npm run import:catalog -- ACCT STRT');
    process.exit(1);
  }
  const dir = path.join(process.cwd(), IMPORTED_CATALOG_DIR);
  mkdirSync(dir, { recursive: true });
  for (const subject of subjects) {
    const url = `https://catalog.northeastern.edu/course-descriptions/${subject}/`;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'ask-an-advisor catalog importer (student prototype)' } });
      if (!res.ok) {
        console.error(`${subject.toUpperCase()}: ${url} returned ${res.status}; skipped.`);
        continue;
      }
      const courses = parseCatalogText(htmlToText(await res.text()), url).filter((c) => Number.parseInt(c.code.split(' ')[1], 10) < 5000);
      if (!courses.length) {
        console.error(`${subject.toUpperCase()}: no course blocks recognized at ${url}; skipped.`);
        continue;
      }
      const out = path.join(dir, `imported-${subject}.json`);
      writeFileSync(out, JSON.stringify({ edition: 'imported', retrieved: new Date().toISOString().slice(0, 10), source: url, courses }, null, 2));
      const withPrereqs = courses.filter((c) => c.prerequisites).length;
      console.log(`${subject.toUpperCase()}: ${courses.length} courses (${withPrereqs} with prerequisites) → ${path.relative(process.cwd(), out)}`);
    } catch (error) {
      console.error(`${subject.toUpperCase()}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log('Restart the dev server to load the new data.');
}

void main();
