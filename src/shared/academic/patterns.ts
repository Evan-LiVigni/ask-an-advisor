/**
 * DARS course lists ("SELECT FROM:" / "NOT FROM:").
 *
 * The myPAWS legend describes wildcards (BIOU***, FINA4XXX) and ranges (CHMU300 TO 499); the
 * graduate audit manual shows dash ranges (CHEM5610-7320). Subjects carry forward across bare
 * numbers, so "FINA3301, 3303 OR 3305" is three FINA courses. Lists can also name a NUpath
 * attribute ("COURSES WITH NUPATH ATTRIBUTE EI").
 */
import type { CoursePattern, NUpathCode } from '@/shared/types/audit';
import { courseNumberValue, NON_SUBJECT_WORDS, normalizeCourseCode } from '@/shared/academic/courses';

const NUPATH_CODES: readonly NUpathCode[] = ['ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER', 'WF', 'WD', 'WI', 'EX', 'CE'];

const TOKEN_RE = new RegExp(
  [
    // NUpath attribute reference
    String.raw`(?<attr>\bNU\s?PATH\b[^A-Z0-9]*(?:ATTRIBUTES?\s*)?(?:CODE\s*)?\(?\b(?<attrCode>${NUPATH_CODES.join('|')})\b\)?)`,
    // SUBJ + number / wildcard, optional range end
    String.raw`(?<course>\b(?<subj>[A-Z]{2,4})\s?(?<num>[0-9X*@]{3,4}[A-Z]?)(?![0-9])(?:\s*-\s*(?:(?<subj2>[A-Z]{2,4})\s?)?(?<num2>\d{3,4}))?)`,
    // Bare number (subject carried forward), optional range end
    String.raw`(?<bare>(?<![A-Z0-9])(?<bnum>\d{3,4})(?![0-9])(?:\s*-\s*(?<bnum2>\d{3,4}))?)`,
  ].join('|'),
  'g',
);

function isWildcard(num: string): boolean {
  return /[X*@]/.test(num);
}

/** Parses a SELECT FROM / NOT FROM list into patterns. Unparseable text becomes a single TEXT pattern. */
export function parseCoursePatterns(text: string): CoursePattern[] {
  const source = text.toUpperCase().replace(/\b(?:TO|THRU|THROUGH)\b/g, '-');
  const out: CoursePattern[] = [];
  let lastSubject: string | null = null;
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(source)) !== null) {
    const g = m.groups ?? {};
    if (g.attr && g.attrCode) {
      out.push({ raw: m[0].trim(), kind: 'ATTRIBUTE', attribute: g.attrCode as NUpathCode });
      continue;
    }
    if (g.course && g.subj && g.num) {
      if (NON_SUBJECT_WORDS.has(g.subj)) {
        // "OR 3303" — treat the number as bare and keep the previous subject.
        if (lastSubject && /^\d{3,4}$/.test(g.num)) pushNumber(out, lastSubject, g.num, g.num2 ?? null, m[0]);
        continue;
      }
      lastSubject = g.subj;
      if (/^[X*@]+$/.test(g.num)) {
        out.push({ raw: m[0].trim(), kind: 'SUBJECT', subject: g.subj });
      } else if (isWildcard(g.num)) {
        out.push({ raw: m[0].trim(), kind: 'WILDCARD', subject: g.subj, number: g.num });
      } else {
        pushNumber(out, g.subj, g.num, g.num2 ?? null, m[0], g.subj2 ?? null);
      }
      continue;
    }
    if (g.bare && g.bnum && lastSubject) pushNumber(out, lastSubject, g.bnum, g.bnum2 ?? null, m[0]);
  }
  if (out.length === 0 && text.trim()) out.push({ raw: text.trim(), kind: 'TEXT' });
  return out;
}

function pushNumber(out: CoursePattern[], subject: string, num: string, num2: string | null, raw: string, subject2: string | null = null): void {
  if (num2 && (!subject2 || subject2 === subject)) {
    const min = courseNumberValue(num);
    const max = courseNumberValue(num2);
    out.push({ raw: raw.trim(), kind: 'RANGE', subject, min: Math.min(min, max), max: Math.max(min, max) });
    return;
  }
  const code = normalizeCourseCode(`${subject} ${num}`);
  if (code) out.push({ raw: raw.trim(), kind: 'EXACT', subject, number: code.split(' ')[1] });
}

/** Display form of a pattern: "FINA 4390", "FINA 4XXX", "CHEM 5610–7320", "Any ARTH", "NUpath EI". */
export function describePattern(p: CoursePattern): string {
  switch (p.kind) {
    case 'EXACT':
      return `${p.subject} ${p.number}`;
    case 'WILDCARD':
      return `${p.subject} ${p.number}`;
    case 'RANGE':
      return `${p.subject} ${p.min}–${p.max}`;
    case 'SUBJECT':
      return `Any ${p.subject}`;
    case 'ATTRIBUTE':
      return `NUpath ${p.attribute}`;
    default:
      return p.raw;
  }
}

/**
 * Does `courseCode` fit the pattern? Returns null when the answer depends on data the audit
 * doesn't carry (a NUpath attribute or free text), so callers never guess.
 */
export function patternMatches(p: CoursePattern, courseCode: string, courseAttributes?: readonly NUpathCode[]): boolean | null {
  const code = normalizeCourseCode(courseCode);
  if (!code) return false;
  const [subject, number] = code.split(' ');
  switch (p.kind) {
    case 'EXACT':
      return p.subject === subject && p.number === number;
    case 'SUBJECT':
      return p.subject === subject;
    case 'WILDCARD': {
      if (p.subject !== subject || !p.number) return false;
      const pattern = p.number.replace(/[A-Z]$/, '');
      const digits = number.replace(/[A-Z]$/, '');
      if (pattern.length > digits.length) return false;
      for (let i = 0; i < pattern.length; i += 1) {
        const c = pattern[i];
        if (c !== 'X' && c !== '*' && c !== '@' && c !== digits[i]) return false;
      }
      return true;
    }
    case 'RANGE': {
      if (p.subject !== subject || p.min === undefined || p.max === undefined) return false;
      let value = courseNumberValue(number);
      // Three-digit ranges on four-digit numbers compare the leading digits ("300 TO 499" ⊇ 3301).
      if (String(p.max).length === 3 && String(value).length === 4) value = Math.floor(value / 10);
      return value >= p.min && value <= p.max;
    }
    case 'ATTRIBUTE':
      if (!courseAttributes) return null;
      return p.attribute !== undefined && courseAttributes.includes(p.attribute);
    default:
      return null;
  }
}

/** Every concrete course code named in a pattern list (EXACT patterns only). */
export function exactCodes(patterns: readonly CoursePattern[]): string[] {
  return patterns.filter((p) => p.kind === 'EXACT').map((p) => `${p.subject} ${p.number}`);
}
