/**
 * The list of undergraduate majors, read from the online catalog's A–Z index
 * (catalog.northeastern.edu/azindex/), and a forgiving name search over it.
 *
 * Only bachelor's programs are kept: entries whose name carries a degree ("Economics, BS (Boston)",
 * "Business Administration, BSBA (Boston)"). Pure text in, data out.
 */
import { htmlText } from '@/features/change-major/catalog/requirements';

export interface CatalogProgram {
  /** "Economics, BS (Boston)" */
  name: string;
  /** "/undergraduate/social-sciences-humanities/economics/economics-bs/" */
  path: string;
}

/** A path the app may fetch: an undergraduate catalog page, nothing else. */
export const PROGRAM_PATH = /^\/undergraduate\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\/(?:index\.html)?$/;

const DEGREE = /,\s*B[A-Za-z]{1,6}\b/;

export function parseProgramIndex(html: string): CatalogProgram[] {
  const out: CatalogProgram[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const path = m[1].replace(/index\.html$/, '');
    const name = htmlText(m[2]);
    if (!PROGRAM_PATH.test(path) || !DEGREE.test(name) || seen.has(path)) continue;
    seen.add(path);
    out.push({ name, path });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Short names students type for majors. */
const ALIASES: ReadonlyArray<[RegExp, string]> = [
  [/^cs$/, 'computer science'],
  [/^ds$/, 'data science'],
  [/^(bsba|business|biz)$/, 'business administration'],
  [/^(econ|econs)$/, 'economics'],
  [/^psych$/, 'psychology'],
  [/^(poli ?sci|polisci)$/, 'political science'],
  [/^bio$/, 'biology'],
  [/^chem$/, 'chemistry'],
  [/^(mech ?e|meche)$/, 'mechanical engineering'],
  [/^(comm|comms)$/, 'communication studies'],
  [/^(crim|cj)$/, 'criminal justice'],
  [/^math$/, 'mathematics'],
];

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

const STOP = new Set(['and', 'of', 'in', 'the', 'with', 'major', 'degree']);

export function searchPrograms(query: string, programs: readonly CatalogProgram[], limit = 10): CatalogProgram[] {
  let q = query.trim().toLowerCase();
  for (const [re, to] of ALIASES) if (re.test(q)) q = to;
  const terms = words(q).filter((w) => !STOP.has(w));
  if (terms.length === 0) return [];
  const scored: Array<{ p: CatalogProgram; score: number }> = [];
  for (const p of programs) {
    const name = p.name.toLowerCase();
    const nameWords = words(p.name);
    if (!terms.every((t) => nameWords.some((w) => w.startsWith(t)))) continue;
    const field = name.split(',')[0];
    let score = 0;
    if (field === q) score += 100; // "economics" → Economics, BA / BS before combined majors
    if (name.startsWith(q)) score += 40;
    if (/\(boston\)/.test(name)) score += 5;
    score -= field.length / 10; // shorter (single-field) names first
    scored.push({ p, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name)).slice(0, limit).map((s) => s.p);
}

/** The program a student picked: an exact path from the list, or an exact (case-insensitive) name. */
export function findProgram(input: string, programs: readonly CatalogProgram[]): CatalogProgram | null {
  const v = input.trim();
  const path = v.replace(/index\.html$/, '');
  return programs.find((p) => p.path === path) ?? programs.find((p) => p.name.toLowerCase() === v.toLowerCase()) ?? null;
}

const COLLEGES: Record<string, string> = {
  business: "D'Amore-McKim School of Business",
  'arts-media-design': 'College of Arts, Media and Design',
  'computer-information-science': 'Khoury College of Computer Sciences',
  engineering: 'College of Engineering',
  'health-sciences': 'Bouvé College of Health Sciences',
  science: 'College of Science',
  'social-sciences-humanities': 'College of Social Sciences and Humanities',
};

export function collegeForPath(path: string): string | null {
  return COLLEGES[path.split('/')[2] ?? ''] ?? null;
}
