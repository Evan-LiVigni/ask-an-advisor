/**
 * Academic terms as they appear on Northeastern audits.
 *
 * Accepted spellings:
 *   DARS short codes   FL24 / FA24 (Fall 2024), SP25, S125 (Summer 1), S225 (Summer 2), SU25 / SM25 / SF25 (Summer Full)
 *   Banner term codes  202510 = Fall 2024, 202530 = Spring 2025, 202540 = Summer 1, 202550 = Summer Full, 202560 = Summer 2
 *                      (the year is the academic year that ends in spring, so fall belongs to the previous calendar year)
 *   Words              "Fall 2024", "Summer 1 2025", "Summer II 2025", "Summer Full 2025", "Summer 2025"
 *   Transfer markers   TR, TE, TRANS, AP (no calendar year)
 */
import type { AuditTerm, TermSeason } from '@/shared/types/audit';

const SEASON_LABEL: Record<TermSeason, string> = {
  FALL: 'Fall',
  SPRING: 'Spring',
  SUMMER_1: 'Summer 1',
  SUMMER_2: 'Summer 2',
  SUMMER_FULL: 'Summer Full',
  TRANSFER: 'Transfer',
  UNKNOWN: 'Unknown term',
};

/** Calendar order inside one year: Spring (Jan) < Summer 1 (May) < Summer Full < Summer 2 (Jul) < Fall (Sep). */
const SEASON_OFFSET: Record<TermSeason, number> = {
  SPRING: 0.1,
  SUMMER_1: 0.4,
  SUMMER_FULL: 0.45,
  SUMMER_2: 0.6,
  FALL: 0.8,
  TRANSFER: 0,
  UNKNOWN: 0.99,
};

const SHORT_SEASON: Record<string, TermSeason> = {
  FL: 'FALL',
  FA: 'FALL',
  SP: 'SPRING',
  S1: 'SUMMER_1',
  S2: 'SUMMER_2',
  SU: 'SUMMER_FULL',
  SM: 'SUMMER_FULL',
  SF: 'SUMMER_FULL',
};

const BANNER_SEASON: Record<string, TermSeason> = {
  '10': 'FALL',
  '30': 'SPRING',
  '40': 'SUMMER_1',
  '50': 'SUMMER_FULL',
  '60': 'SUMMER_2',
};

/** Source for a term token inside a DARS course line (used by the course-line regex). */
export const TERM_TOKEN_SOURCE = String.raw`(?:(?:FL|FA|SP|S1|S2|SU|SM|SF)\d{2}|20\d{4}|TRANS|TR|TE|AP)`;

export const TRANSFER_TERM_CODES = new Set(['TR', 'TE', 'TRANS', 'AP']);

function make(code: string, season: TermSeason, year: number | null): AuditTerm {
  const label = season === 'TRANSFER' ? 'Transfer / AP credit' : year === null ? SEASON_LABEL[season] : `${SEASON_LABEL[season]} ${year}`;
  const sortKey = season === 'TRANSFER' ? 0 : year === null ? 9999 : year + SEASON_OFFSET[season];
  return { code, label, season, year, sortKey };
}

function expandYear(twoDigit: string): number {
  const n = Number.parseInt(twoDigit, 10);
  return n >= 70 ? 1900 + n : 2000 + n;
}

/** Parses any supported term spelling. Returns null when the text is not a term. */
export function parseTerm(raw: string | null | undefined): AuditTerm | null {
  if (!raw) return null;
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text) return null;
  const upper = text.toUpperCase();

  if (TRANSFER_TERM_CODES.has(upper)) return make(upper, 'TRANSFER', null);

  const short = /^(FL|FA|SP|S1|S2|SU|SM|SF)(\d{2})$/.exec(upper);
  if (short) return make(upper, SHORT_SEASON[short[1]], expandYear(short[2]));

  const banner = /^(20\d{2})(10|30|40|50|60)$/.exec(upper);
  if (banner) {
    const academicYear = Number.parseInt(banner[1], 10);
    const season = BANNER_SEASON[banner[2]];
    return make(upper, season, season === 'FALL' ? academicYear - 1 : academicYear);
  }

  const words =
    /^(FALL|AUTUMN|SPRING|SUMMER(?:\s+(?:1|I|ONE|2|II|TWO|FULL))?|FULL\s+SUMMER)\s*(?:TERM|SEMESTER|SESSION)?\s*(?:OF\s+)?'?(\d{4}|\d{2})$/.exec(upper);
  if (words) {
    const seasonWord = words[1].replace(/\s+/g, ' ');
    const year = words[2].length === 2 ? expandYear(words[2]) : Number.parseInt(words[2], 10);
    let season: TermSeason;
    if (seasonWord === 'FALL' || seasonWord === 'AUTUMN') season = 'FALL';
    else if (seasonWord === 'SPRING') season = 'SPRING';
    else if (/SUMMER (1|I|ONE)$/.test(seasonWord)) season = 'SUMMER_1';
    else if (/SUMMER (2|II|TWO)$/.test(seasonWord)) season = 'SUMMER_2';
    else season = 'SUMMER_FULL';
    return make(text, season, year);
  }

  // "2027 Fall" ordering, seen in some exports.
  const reversed = /^(\d{4})\s+(FALL|SPRING|SUMMER 1|SUMMER 2|SUMMER FULL)$/.exec(upper);
  if (reversed) return parseTerm(`${reversed[2]} ${reversed[1]}`);

  return null;
}

/** Canonical label for a term string ("FL27" → "Fall 2027"); returns the input when unparseable. */
export function normalizeTermLabel(raw: string): string {
  return parseTerm(raw)?.label ?? raw.trim();
}

export function compareTerms(a: AuditTerm | null, b: AuditTerm | null): number {
  return (a?.sortKey ?? 9999) - (b?.sortKey ?? 9999);
}

/** Semester terms carry the 16 SH standard load; Summer 1 and Summer 2 are half-terms (8 SH standard). */
export function isHalfTerm(term: AuditTerm): boolean {
  return term.season === 'SUMMER_1' || term.season === 'SUMMER_2';
}

const FORWARD_SEQUENCE: TermSeason[] = ['SPRING', 'SUMMER_1', 'SUMMER_2', 'FALL'];

/** The academic term that follows `term` (Summer Full is skipped; students plan Summer 1/2). */
export function nextTerm(term: AuditTerm): AuditTerm {
  if (term.year === null) throw new Error(`Cannot advance from ${term.label}`);
  const season = term.season === 'SUMMER_FULL' ? 'SUMMER_1' : term.season;
  const index = FORWARD_SEQUENCE.indexOf(season);
  if (index === FORWARD_SEQUENCE.length - 1) return make(`SP${String(term.year + 1).slice(2)}`, 'SPRING', term.year + 1);
  const nextSeason = FORWARD_SEQUENCE[index + 1];
  const prefix = { SPRING: 'SP', SUMMER_1: 'S1', SUMMER_2: 'S2', FALL: 'FL' }[nextSeason as 'SPRING' | 'SUMMER_1' | 'SUMMER_2' | 'FALL'];
  return make(`${prefix}${String(term.year).slice(2)}`, nextSeason, term.year);
}

/** Every term after `from` up to and including `to`. */
export function termsBetween(from: AuditTerm, to: AuditTerm, limit = 24): AuditTerm[] {
  const out: AuditTerm[] = [];
  let cursor = from;
  while (out.length < limit) {
    cursor = nextTerm(cursor);
    if (cursor.sortKey > to.sortKey) break;
    out.push(cursor);
  }
  return out;
}

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12,
};

export function monthFromName(name: string): number | null {
  return MONTHS[name.trim().slice(0, 4).toUpperCase()] ?? MONTHS[name.trim().slice(0, 3).toUpperCase()] ?? null;
}

/** The term a graduation month falls in: May → Spring, June → Summer 1, Aug → Summer 2, Dec → Fall. */
export function termForGraduation(month: number | null, year: number | null): AuditTerm | null {
  if (!month || !year) return null;
  if (month <= 5) return make(`SP${String(year).slice(2)}`, 'SPRING', year);
  if (month === 6) return make(`S1${String(year).slice(2)}`, 'SUMMER_1', year);
  if (month <= 8) return make(`S2${String(year).slice(2)}`, 'SUMMER_2', year);
  return make(`FL${String(year).slice(2)}`, 'FALL', year);
}

/** The term containing a calendar date (used to tell past, current, and future terms apart). */
export function termForDate(date: Date): AuditTerm {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  if (month <= 4) return make(`SP${String(year).slice(2)}`, 'SPRING', year);
  if (month <= 6) return make(`S1${String(year).slice(2)}`, 'SUMMER_1', year);
  if (month <= 8) return make(`S2${String(year).slice(2)}`, 'SUMMER_2', year);
  return make(`FL${String(year).slice(2)}`, 'FALL', year);
}
