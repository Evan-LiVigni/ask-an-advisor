/** Server-side catalog: the bundled 2026–2027 data plus anything imported into ./catalog-data. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BASE_CATALOG, type CatalogCourseRecord } from '@/shared/catalog/data/base-2026-27';
import { createCatalog, type CourseCatalog } from '@/shared/catalog/catalog';

export const IMPORTED_CATALOG_DIR = 'catalog-data';

function isRecord(value: unknown): value is CatalogCourseRecord {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.code === 'string' && typeof v.title === 'string' && typeof v.hours === 'string' && (v.prerequisites === null || typeof v.prerequisites === 'string');
}

let cached: CourseCatalog | null = null;

export function getCatalog(): CourseCatalog {
  if (cached) return cached;
  const records: CatalogCourseRecord[] = [...BASE_CATALOG.courses];
  const sources = [BASE_CATALOG.source];
  const dir = path.join(process.cwd(), IMPORTED_CATALOG_DIR);
  try {
    if (existsSync(dir)) {
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
        const data = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { courses?: unknown[] };
        if (!Array.isArray(data.courses)) continue;
        records.push(...data.courses.filter(isRecord));
        sources.push(`${IMPORTED_CATALOG_DIR}/${file}`);
      }
    }
  } catch {
    // A malformed import must not take the advisor down; the bundled data still loads.
  }
  cached = createCatalog(records, BASE_CATALOG.edition, sources);
  return cached;
}
