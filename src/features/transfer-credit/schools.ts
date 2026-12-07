/**
 * Finding a school in the database's Institution list from what a student types: "Bunker Hill",
 * "BMCC", "Baruch", "AP", "IB". Also the named groups the reverse search can look through.
 */
import type { Institution } from '@/features/transfer-credit/types';

const SHORT_NAMES: Record<string, string> = {
  ap: 'advanced placement',
  'ap exam': 'advanced placement',
  'ap exams': 'advanced placement',
  ib: 'international baccalaureate',
  'ib exam': 'international baccalaureate',
  bhcc: 'bunker hill community college',
  bmcc: 'cuny borough of manhattan community college',
  rcc: 'roxbury community college',
  nscc: 'north shore community college',
  bu: 'boston university',
  bc: 'boston college',
  mit: 'massachusetts institute of technology',
  nyu: 'new york university',
  wpi: 'worcester polytechnic institute',
  'mass bay': 'mass bay community college',
  massbay: 'mass bay community college',
  baruch: 'cuny baruch college',
  hunter: 'hunter college',
  laguardia: 'la guardia community college cuny',
};

const STOP = new Set(['the', 'of', 'at', 'and', '&', 'in']);

export function schoolTokens(text: string): string[] {
  const lower = text.toLowerCase().replace(/[’']/g, '');
  const expanded = SHORT_NAMES[lower.trim()] ?? lower;
  return expanded
    .replace(/\bcc\b/g, 'community college')
    .replace(/\buniv\b/g, 'university')
    .replace(/\bcoll\b/g, 'college')
    .replace(/\bst\b\.?/g, 'saint')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w));
}

export interface SchoolMatch {
  match: Institution | null;
  /** Up to 6 close names when the input is ambiguous or not found. */
  candidates: Institution[];
}

/** Resolves a school name or database code. Exam boards resolve too ("AP" → Advanced Placement). */
export function findSchool(input: string, institutions: readonly Institution[]): SchoolMatch {
  const raw = input.trim();
  if (!raw) return { match: null, candidates: [] };
  const byCode = institutions.find((i) => i.code.toUpperCase() === raw.toUpperCase());
  if (byCode) return { match: byCode, candidates: [] };
  const query = schoolTokens(raw);
  if (!query.length) return { match: null, candidates: [] };
  const exactName = institutions.find((i) => schoolTokens(i.name).join(' ') === query.join(' '));
  if (exactName) return { match: exactName, candidates: [] };

  const scored = institutions
    .map((i) => {
      const name = schoolTokens(i.name);
      const hits = query.filter((q) => name.some((n) => n === q || (q.length >= 4 && n.startsWith(q)))).length;
      // Fewer extra words = closer ("Bunker Hill Community College" beats "Bunker Hill ... Extension").
      return { i, hits, all: hits === query.length, extra: name.length - hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => Number(b.all) - Number(a.all) || b.hits - a.hits || a.extra - b.extra || a.i.name.localeCompare(b.i.name));
  if (!scored.length) return { match: null, candidates: [] };
  const complete = scored.filter((s) => s.all);
  if (complete.length === 1) return { match: complete[0].i, candidates: [] };
  // Several full matches: "Middlesex Community College" is in both Massachusetts and Connecticut.
  return { match: null, candidates: (complete.length ? complete : scored).slice(0, 6).map((s) => s.i) };
}

/** Type-ahead for the Transfer tab: schools whose name contains every word typed, shortest names first. */
export function searchSchools(input: string, institutions: readonly Institution[], limit = 10): Institution[] {
  const query = schoolTokens(input);
  if (!query.length) return [];
  return institutions
    .map((i) => ({ i, name: schoolTokens(i.name) }))
    .filter(({ name }) => query.every((q) => name.some((n) => n.startsWith(q))))
    .sort((a, b) => a.name.length - b.name.length || a.i.name.localeCompare(b.i.name))
    .slice(0, limit)
    .map(({ i }) => i);
}

/** Rough school type from the name, used only for the 60 SH two-year-school cap. */
export function schoolKind(name: string): 'TWO_YEAR' | 'EXAM' | 'FOUR_YEAR_OR_OTHER' {
  if (/advanced placement|international baccalaureate|baccalaureate|a-level|general certificate|abitur|pre-u|examination|exam\b|\bCAPE\b|NEWL|certificate exam/i.test(name)) return 'EXAM';
  if (/community college|junior college|technical college|technical community|\bcc\b|two[- ]year/i.test(name)) return 'TWO_YEAR';
  return 'FOUR_YEAR_OR_OTHER';
}

export function examBoard(name: string): 'AP' | 'IB' | 'OTHER_EXAM' | null {
  if (/advanced placement/i.test(name)) return 'AP';
  if (/international baccalaureate/i.test(name)) return 'IB';
  return schoolKind(name) === 'EXAM' ? 'OTHER_EXAM' : null;
}

/**
 * Named groups for the reverse search ("Which CUNY schools have something for ACCT 1201?"). Each group
 * is a short, hand-picked list so a search never sprawls across hundreds of schools.
 */
export const SCHOOL_GROUPS: Record<string, { label: string; names: RegExp[] }> = {
  cuny: {
    label: 'CUNY colleges (New York City)',
    names: [/^CUNY\b/i, /\(CUNY\)/i, /^Hunter College$/i, /^College of Staten Island$/i, /^New York City College of Technology$/i, /^Queens College/i],
  },
  'boston-community-colleges': {
    label: 'Boston-area community colleges',
    names: [/^Bunker Hill Community College$/i, /^Roxbury Community College$/i, /^Mass Bay Community College$/i, /^Middlesex Community College \(Massachusetts\)$/i, /^North Shore Community College$/i, /^Quincy College$/i, /^Massasoit Community College$/i],
  },
  'massachusetts-state-universities': {
    label: 'Massachusetts state universities',
    // Spelled as NEU's institution list spells them (checked against it on 2026-12-07).
    names: [
      /^UMASS - (Amherst|Boston|Dartmouth|Lowell)$/i,
      /^Bridgewater State University$/i,
      /^Fitchburg State University$/i,
      /^Framingham State University/i,
      /^Salem State University/i,
      /^Westfield State/i,
      /^Worcester State University/i,
      /^Massachusetts College of Liberal Arts$/i,
      /^Massachusetts College of Art/i,
      /^Massachusetts Maritime Academy$/i,
    ],
  },
};

export function schoolsInGroup(group: string, institutions: readonly Institution[]): Institution[] {
  const key = group.toLowerCase().trim().replace(/\s+/g, '-');
  const g = SCHOOL_GROUPS[key] ?? Object.values(SCHOOL_GROUPS).find((x) => x.label.toLowerCase().includes(group.toLowerCase().trim()));
  if (!g) return [];
  return institutions.filter((i) => g.names.some((re) => re.test(i.name)) && !/non-transferable/i.test(i.name));
}
