/**
 * Banner's per-section prerequisites and registration restrictions, as its class-search popups show
 * them. Used for courses the catalog data can't check (mostly ones found by NUpath search), so a
 * schedule doesn't suggest a class the student can't register for.
 *
 * Pure parsing; the client fetches the HTML.
 */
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
 * expression the catalog parser understands. A subject it can't map, or a test score, becomes a
 * clause to check by hand. null when Banner lists no prerequisites.
 */
export function parseBannerPrerequisites(html: string, subjects: ReadonlyMap<string, string>): string | null {
  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(html)?.[1];
  if (!body) return null;
  const parts: string[] = [];
  for (const tr of body.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? []).map(stripTags);
    if (cells.length < 9) continue;
    const [andOr, open, test, score, subject, number, , grade, close] = cells;
    let item = '';
    if (subject && number) {
      const code = subjects.get(subject.toLowerCase());
      const minGrade = /^[A-F][+-]?$/.test(grade) ? grade : null;
      item = code ? `${code} ${number}${minGrade ? ` with a minimum grade of ${minGrade}` : ''}` : `${subject} ${number} course`;
    } else if (test) {
      item = `a test score ${test.replace(/[()]/g, '')}${score ? ` of ${score}` : ''}`;
    }
    const startsSomething = Boolean(item || open.includes('('));
    if (/^(and|or)$/i.test(andOr)) parts.push(` ${andOr.toLowerCase()} `);
    else if (startsSomething && parts.length && parts[parts.length - 1] !== '(') parts.push(' and ');
    if (open.includes('(')) parts.push('(');
    if (item) parts.push(item);
    if (close.includes(')')) parts.push(')');
  }
  const text = parts.join('').replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').trim();
  return /[A-Z]{2,4} \d|course|test score/.test(text) ? text : null;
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

/**
 * Why a student outside the listed majors can't register, or null. Only major-style restrictions
 * are judged; class standing and level are left to the registration system.
 * `programNames` are the student's majors as the audit prints them ("BUSINESS ADMINISTRATION, BSBA (BOSTON)").
 */
export function restrictedFromStudent(restrictions: readonly BannerRestriction[], programNames: readonly string[]): string | null {
  const names = programNames.map((p) => p.split(',')[0].replace(/\(.*?\)/g, '').trim().toLowerCase()).filter((n) => n.length >= 4);
  if (!names.length) return null;
  const matches = (value: string) => names.some((n) => value.toLowerCase().includes(n));
  for (const r of restrictions) {
    if (!MAJOR_KINDS.test(r.kind) || !r.values.length) continue;
    if (r.must && !r.values.some(matches)) return `Open only to certain majors (${r.values.slice(0, 2).join(', ')}${r.values.length > 2 ? ', …' : ''}).`;
    if (!r.must && r.values.some(matches)) return 'Your major is excluded from this section.';
  }
  return null;
}
