/**
 * Server side of "type a major": fetches the catalog's A–Z index and a program's page from
 * catalog.northeastern.edu, caches them, and builds the estimated what-if audit.
 *
 * Only paths found in the A–Z index are ever fetched, on the catalog's own host. Nothing about the
 * student is sent: the requests are plain page loads.
 */
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import { CATALOG_ORIGIN, estimateWhatIf, type CatalogWhatIf } from '@/features/change-major/catalog/estimate';
import { findProgram, parseProgramIndex, PROGRAM_PATH, searchPrograms, type CatalogProgram } from '@/features/change-major/catalog/programs';
import { parseCatalogRequirements } from '@/features/change-major/catalog/requirements';

export type FetchCatalogHtml = (path: string) => Promise<string>;

const INDEX_PATH = '/azindex/';
const TTL_MS = 12 * 60 * 60 * 1000;
const TIMEOUT_MS = 12_000;

export const fetchCatalogHtml: FetchCatalogHtml = async (path) => {
  if (path !== INDEX_PATH && !PROGRAM_PATH.test(path)) throw new Error('Not a catalog page.');
  let last: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 600));
    try {
      const res = await fetch(`${CATALOG_ORIGIN}${path}`, {
        headers: { 'User-Agent': 'ask-an-advisor (Northeastern student prototype)', Accept: 'text/html' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: 'no-store',
      });
      if (res.ok) return await res.text();
      last = new Error(`The catalog answered ${res.status}.`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error('The catalog could not be reached.');
};

interface Cached<T> {
  value: T;
  at: number;
}

function cache(): Map<string, Cached<unknown>> {
  // globalThis keeps it across Next.js dev hot reloads.
  const g = globalThis as unknown as Record<string, Map<string, Cached<unknown>> | undefined>;
  if (!g.__askAnAdvisorCatalog) g.__askAnAdvisorCatalog = new Map();
  return g.__askAnAdvisorCatalog;
}

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache().get(key) as Cached<T> | undefined;
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await load();
  cache().set(key, { value, at: Date.now() });
  return value;
}

export function clearCatalogCache(): void {
  cache().clear();
}

export async function loadPrograms(fetchHtml: FetchCatalogHtml = fetchCatalogHtml): Promise<CatalogProgram[]> {
  return cached('index', async () => {
    const list = parseProgramIndex(await fetchHtml(INDEX_PATH));
    if (list.length === 0) throw new Error('The catalog index listed no programs.');
    return list;
  });
}

export async function findPrograms(query: string, fetchHtml: FetchCatalogHtml = fetchCatalogHtml): Promise<CatalogProgram[]> {
  return searchPrograms(query, await loadPrograms(fetchHtml));
}

export type CatalogWhatIfResult =
  | { ok: true; program: CatalogProgram; whatIf: CatalogWhatIf }
  | { ok: false; status: number; error: string };

const UNREACHABLE = "Northeastern's online catalog couldn't be reached. Try again in a minute, or upload a what-if audit instead.";

export async function catalogWhatIf(current: ParsedDegreeAudit, input: string, fetchHtml: FetchCatalogHtml = fetchCatalogHtml): Promise<CatalogWhatIfResult> {
  let programs: CatalogProgram[];
  try {
    programs = await loadPrograms(fetchHtml);
  } catch {
    return { ok: false, status: 503, error: UNREACHABLE };
  }
  const program = findProgram(input, programs);
  if (!program) return { ok: false, status: 404, error: "That major isn't in Northeastern's catalog list. Pick one from the suggestions." };

  let page: string;
  try {
    page = await cached(`page:${program.path}`, () => fetchHtml(program.path));
  } catch {
    return { ok: false, status: 503, error: UNREACHABLE };
  }
  const reqs = parseCatalogRequirements(page);
  if (!reqs || reqs.sections.length === 0) {
    return {
      ok: false,
      status: 422,
      error: `The catalog page for ${program.name} doesn't list course requirements the app can read. Run a what-if audit in Student Hub and upload it instead.`,
    };
  }
  return { ok: true, program, whatIf: estimateWhatIf(current, program, reqs) };
}
