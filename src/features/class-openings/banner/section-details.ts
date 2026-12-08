/**
 * Banner's per-section prerequisites and registration restrictions, as its class-search popups show
 * them. Used for courses the catalog data can't check (mostly ones found by NUpath search), so a
 * schedule doesn't suggest a class the student can't register for.
 *
 * Pure parsing; the client fetches the HTML.
 */
import type { ClassStanding } from '@/shared/types/audit';
import { decodeEntities } from '@/features/class-openings/banner/parse';

export interface BannerRestriction {
  /** true for "Must be enrolled in…", false for "Cannot be enrolled in…". */
  must: boolean;
  /** "Majors", "Levels", "Classes", "Colleges", "Programs", "Fields of Study (Major, Minor or Concentration)". */
  kind: string;
  /** "Business Administration (BUAD)" */
  values: string[];
}

export interface SectionDetails {
  /** In the catalog's prerequisite wording ("(ARCH 1110 with a minimum grade of D-)"); null when there are none. */
  prerequisites: string | null;
  restrictions: BannerRestriction[];
}

const stripTags = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' '));

/** A name safe to put inside a prerequisite clause: letters only, no "and"/"or", no codes. */
const plainName = (name: string): string =>
  name
    .replace(/\b(and|or)\b/gi, '&')
    .replace(/[^A-Za-z& ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Subject list from /classSearch/get_subject: "finance & insurance" → "FINA". */
export function parseBannerSubjects(body: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(body)) return map;
  for (const row of body) {
    const r = row as { code?: unknown; description?: unknown };
    if (typeof r.code === 'string' && typeof r.description === 'string') map.set(decodeEntities(r.description).toLowerCase(), r.code.trim().toUpperCase());
  }
  return map;
}

/**
 * The prerequisite table (And/Or, "(", Test, Score, Subject, Course Number, Level, Grade, ")") as one
 * expression the catalog parser understands. A subject it can't map is left out when it is one of
 * several alternatives and otherwise, like a test score, becomes a clause to check by hand. null when
 * Banner lists no prerequisites.
 */
export function parseBannerPrerequisites(html: string, subjects: ReadonlyMap<string, string>): string | null {
  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(html)?.[1];
  if (!body) return null;
  const rows = (body.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [])
    .map((tr) => (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? []).map(stripTags))
    .filter((cells) => cells.length >= 9);
  const parts: string[] = [];
  rows.forEach((cells, i) => {
    const [andOr, open, test, , subject, number, , grade, close] = cells;
    let item = '';
    if (subject && number) {
      const code = subjects.get(subject.toLowerCase());
      const minGrade = /^[A-F][+-]?$/.test(grade) ? grade : null;
      if (code) item = `${code} ${number}${minGrade ? ` with a minimum grade of ${minGrade}` : ''}`;
      else {
        // Banner lists only this term's subjects, so an older one (e.g. "Academic Writing - MMC") may
        // be missing. As one of several alternatives it is left out (no student here has taken it);
        // on its own it becomes a plain clause to check by hand, with nothing the parser could misread.
        const alternative = /^or$/i.test(andOr) || /^or$/i.test(rows[i + 1]?.[0] ?? '');
        item = alternative ? '' : `a course in ${plainName(subject)}`;
      }
    } else if (test) {
      item = `a test score in ${plainName(test)}`;
    }
    const startsSomething = Boolean(item || open.includes('('));
    if (/^(and|or)$/i.test(andOr) && (item || open.includes('('))) parts.push(` ${andOr.toLowerCase()} `);
    else if (startsSomething && parts.length && parts[parts.length - 1] !== '(') parts.push(' and ');
    if (open.includes('(')) parts.push('(');
    if (item) parts.push(item);
    if (close.includes(')')) parts.push(')');
  });
  let text = parts.join('');
  // Tidy what a left-out alternative leaves behind: "( or X" and "X or )".
  for (let i = 0; i < 3; i += 1) {
    text = text
      .replace(/\(\s*(?:or|and)\s+/g, '(')
      .replace(/\s+(?:or|and)\s*\)/g, ')')
      .replace(/^\s*(?:or|and)\s+/, '')
      .replace(/\(\s*\)/g, '');
  }
  text = text.replace(/\s+/g, ' ').trim();
  return /[A-Z]{2,4} \d|a course in|test score/.test(text) ? text : null;
}

/** The restriction popup: "Must be enrolled in one of the following Majors: …". */
export function parseBannerRestrictions(html: string): BannerRestriction[] {
  const out: BannerRestriction[] = [];
  const blocks = html.split(/<span class="status-bold">/i).slice(1);
  for (const block of blocks) {
    const head = /^(Must|Cannot) be enrolled in one of the following ([^:<]+):/i.exec(stripTags(block.split(/<\/span>/i)[0] ?? ''));
    if (!head) continue;
    const values = [...block.matchAll(/<span class="detail-popup-indentation">([\s\S]*?)<\/span>/gi)].map((m) => stripTags(m[1])).filter(Boolean);
    out.push({ must: head[1].toLowerCase() === 'must', kind: head[2].trim(), values });
  }
  return out;
}

const MAJOR_KINDS = /^(majors|programs|fields of study|degrees)/i;

/** Who is registering, for judging restrictions. */
export interface RestrictionStudent {
  /** Majors as the audit prints them ("BUSINESS ADMINISTRATION, BSBA (BOSTON)"). */
  programs: readonly string[];
  /** "D'AMORE-MCKIM SCHOOL OF BUSINESS" */
  college: string | null;
  /** Class standing from earned hours, as Banner sees it at registration. */
  standing: ClassStanding | null;
}

const squash = (s: string): string => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]/g, '');

/**
 * Why this student can't register, or null. Judges major, college and class-standing restrictions;
 * level and campus are left to the registration system.
 */
export function restrictedFromStudent(restrictions: readonly BannerRestriction[], student: RestrictionStudent): string | null {
  const names = student.programs.map((p) => p.split(',')[0].replace(/\(.*?\)/g, '').trim().toLowerCase()).filter((n) => n.length >= 4);
  const college = student.college ? squash(student.college) : '';
  const matchesMajor = (value: string) => names.some((n) => value.toLowerCase().includes(n));
  const matchesCollege = (value: string) => Boolean(college) && (squash(value).includes(college) || college.includes(squash(value)));
  const matchesStanding = (value: string) => Boolean(student.standing) && value.toLowerCase().includes(student.standing!.toLowerCase());
  const list = (r: BannerRestriction) => `${r.values.slice(0, 2).join(', ')}${r.values.length > 2 ? ', …' : ''}`;
  for (const r of restrictions) {
    if (!r.values.length) continue;
    if (MAJOR_KINDS.test(r.kind) && names.length) {
      if (r.must && !r.values.some(matchesMajor)) return `Open only to certain majors (${list(r)}).`;
      if (!r.must && r.values.some(matchesMajor)) return 'Your major is excluded from this section.';
    }
    if (/^colleges/i.test(r.kind) && college) {
      if (r.must && !r.values.some(matchesCollege)) return `Open only to students in ${list(r)}.`;
      if (!r.must && r.values.some(matchesCollege)) return 'Your college is excluded from this section.';
    }
    if (/^classes/i.test(r.kind) && student.standing) {
      const words = r.values.map((v) => v.replace(/\s*\(.*?\)/g, '').trim()).join(' and ');
      if (r.must && !r.values.some(matchesStanding)) return `Open only to ${words} standing.`;
      if (!r.must && r.values.some(matchesStanding)) return `Not open to ${student.standing.toLowerCase()}s.`;
    }
  }
  return null;
}
