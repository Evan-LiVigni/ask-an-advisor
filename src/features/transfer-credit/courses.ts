/**
 * Matching what a student types ("eco 201", "AP Calc AB", "EC101") to the course codes the transfer
 * database prints ("ECO201", "CALCULUS AB", "CAS EC101").
 */
import type { EquivalencyRow, TransferCourseListing } from '@/features/transfer-credit/types';

/** Letters and digits only, upper case: "CAS EC-101" → "CASEC101". */
export const compactCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Short words exam and course names use, spelled out so "micro" finds "ECON-MIC". */
const ABBREVIATIONS: Record<string, string> = {
  bio: 'biology',
  sci: 'science',
  st: 'studies',
  mac: 'macroeconomics',
  macro: 'macroeconomics',
  mic: 'microeconomics',
  micro: 'microeconomics',
  env: 'environmental',
  apes: 'environmental',
  lit: 'literature',
  gov: 'government',
  eng: 'english',
  amer: 'american',
  hist: 'history',
  calc: 'calculus',
  chem: 'chemistry',
  psych: 'psychology',
  stats: 'statistics',
  stat: 'statistics',
  euro: 'european',
  phys: 'physics',
  apush: 'history',
};

const STOP = new Set(['ap', 'ib', 'exam', 'the', 'and', 'of', 'a', 'an', 'test', 'course', 'class', 'hl', 'sl', 'higher', 'standard', 'level', 'description']);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => ABBREVIATIONS[w] ?? w);
}

/** Same word, or one is a prefix of the other ("comp" / "composition", "calc" / "calculus"). */
function wordMatch(a: string, b: string): 0 | 0.8 | 1 {
  if (a === b) return 1;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.8;
  return 0;
}

export interface ListingMatch {
  match: TransferCourseListing | null;
  /** Close candidates when the input is ambiguous or matched nothing exactly (at most 6). */
  candidates: TransferCourseListing[];
  how: 'EXACT' | 'SUFFIX' | 'TITLE' | 'NONE';
}

/** Finds the database's listing for a course the student named. */
export function matchListing(input: string, listings: readonly TransferCourseListing[]): ListingMatch {
  const want = compactCode(input);
  if (!want) return { match: null, candidates: [], how: 'NONE' };
  const exact = listings.find((l) => compactCode(l.code) === want);
  if (exact) return { match: exact, candidates: [], how: 'EXACT' };

  // "EC101" for Boston University's "CAS EC101"; require a letter+digit code so "101" alone doesn't match.
  if (/[A-Z]/.test(want) && /\d/.test(want)) {
    const suffix = listings.filter((l) => compactCode(l.code).endsWith(want));
    if (suffix.length === 1) return { match: suffix[0], candidates: [], how: 'SUFFIX' };
    if (suffix.length > 1) return { match: null, candidates: suffix.slice(0, 6), how: 'NONE' };
  }

  // Exams and named courses: "AP Calculus AB", "Biology HL", "macro".
  const query = tokens(input);
  if (!query.length) return { match: null, candidates: [], how: 'NONE' };
  const scored = listings
    .map((l) => {
      const hay = tokens(`${l.code} ${l.title ?? ''}`);
      const codeHay = tokens(l.code);
      let score = 0;
      let matched = 0;
      for (const q of query) {
        const best = Math.max(0, ...hay.map((h) => wordMatch(q, h)));
        if (best > 0) matched += 1;
        score += best + 0.5 * Math.max(0, ...codeHay.map((h) => wordMatch(q, h)));
      }
      return { l, score, full: matched === query.length };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => Number(b.full) - Number(a.full) || b.score - a.score || a.l.code.localeCompare(b.l.code));
  if (!scored.length) return { match: null, candidates: [], how: 'NONE' };
  const best = scored[0];
  const tied = scored.filter((s) => s.score === best.score);
  if (best.full && tied.length === 1) return { match: best.l, candidates: [], how: 'TITLE' };
  return { match: null, candidates: scored.slice(0, 6).map((s) => s.l), how: 'NONE' };
}

/** Rows that mention the course on the other school's side. */
export function rowsForCourse(rows: readonly EquivalencyRow[], courseCode: string): EquivalencyRow[] {
  const want = compactCode(courseCode);
  return rows.filter((r) => r.transferCourses.some((c) => compactCode(c) === want));
}

/** The department a listed course belongs to: the longest department code that starts its course code. */
export function departmentFor(courseCode: string, departments: readonly string[]): string | null {
  const code = compactCode(courseCode);
  let best: string | null = null;
  for (const d of departments) {
    const dc = compactCode(d);
    if (dc && code.startsWith(dc) && (!best || dc.length > compactCode(best).length)) best = d;
  }
  return best;
}

/** Department codes at other schools that usually hold equivalents for a Northeastern subject. */
const SUBJECT_HINTS: Record<string, string[]> = {
  ACCT: ['ACC', 'ACCT', 'ACG', 'BUS', 'BUSN'],
  FINA: ['FIN', 'FINA', 'FNC', 'BUS', 'BUSN', 'ECO', 'ECON'],
  ECON: ['ECO', 'ECON', 'EC', 'ECN'],
  MATH: ['MAT', 'MATH', 'MTH', 'MA'],
  MGSC: ['MAT', 'MATH', 'MTH', 'STA', 'STAT', 'BUS', 'QBA'],
  MKTG: ['MKT', 'MKTG', 'MAR', 'BUS'],
  MGMT: ['MGT', 'MGMT', 'MAN', 'BUS'],
  ORGB: ['MGT', 'MGMT', 'MAN', 'BUS', 'PSY'],
  ENTR: ['BUS', 'MGT', 'ENT'],
  INTB: ['BUS', 'INT', 'IB', 'MGT'],
  MISM: ['CIS', 'CIT', 'IT', 'BUS', 'MIS'],
  SCHM: ['BUS', 'MGT', 'OPM', 'OIM'],
  LAW: ['LAW', 'BUS', 'BLS', 'PLG'],
  ENGW: ['ENG', 'ENGL', 'WRT', 'EN'],
  ENGL: ['ENG', 'ENGL', 'LIT', 'EN'],
  BIOL: ['BIO', 'BIOL', 'BI'],
  CHEM: ['CHM', 'CHEM', 'CH'],
  PHYS: ['PHY', 'PHYS', 'PH'],
  CS: ['CS', 'CSC', 'CIS', 'CIT', 'COMP', 'CMP'],
  DS: ['CS', 'CSC', 'DS', 'DATA', 'MAT', 'MATH', 'STAT'],
  PSYC: ['PSY', 'PSYC', 'PY'],
  SOCL: ['SOC', 'SOCL', 'SO'],
  POLS: ['POL', 'POLS', 'GOV', 'PSC', 'PO'],
  HIST: ['HIS', 'HIST', 'HI'],
  PHIL: ['PHI', 'PHIL', 'PH'],
  COMM: ['COM', 'COMM', 'CMT', 'SPC'],
  ARTH: ['ART', 'ARTH', 'AH', 'VMA'],
  ARTF: ['ART', 'ARTF', 'VMA'],
  SPNS: ['SPN', 'SPA', 'SPAN'],
  FRNH: ['FRE', 'FRN', 'FREN'],
  CHNS: ['CHN', 'CHI', 'CHIN'],
};

/** Departments to read first when looking for an equivalent of `neuSubject` at a school. */
export function likelyDepartments(neuSubject: string, departments: readonly string[], neuTitle: string | null, listings: readonly TransferCourseListing[]): string[] {
  const hints = SUBJECT_HINTS[neuSubject.toUpperCase()] ?? [neuSubject.toUpperCase().slice(0, 3)];
  const byHint = departments.filter((d) => hints.some((h) => compactCode(d) === h || compactCode(d).endsWith(h)));
  // Departments whose course titles share a meaningful word with the Northeastern title ("Accounting").
  const words = tokens(neuTitle ?? '').filter((w) => w.length >= 5 && !['principles', 'introduction', 'intro', 'elective', 'general'].includes(w));
  const byTitle = words.length
    ? [...new Set(listings.filter((l) => tokens(l.title ?? '').some((t) => words.includes(t))).map((l) => departmentFor(l.code, departments)).filter((d): d is string => Boolean(d)))]
    : [];
  return [...new Set([...byHint, ...byTitle])];
}
