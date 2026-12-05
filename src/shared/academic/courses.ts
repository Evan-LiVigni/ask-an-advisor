/**
 * Course codes, grade codes, and DARS course lines.
 *
 * A DARS course line looks like:
 *     FL25 FINA3303   4.00 A-    INVESTMENTS
 *     TR   ENGW1111   4.00 T     FIRST-YEAR WRITING
 *     SP25 MATH1231   4.00 >X F  CALC FOR BUS & ECON
 * term · course · semester hours · grade · optional symbols · title. Some exports put the title
 * first and the term last; both layouts are recognised.
 */
import type { CourseStatus, DarsCourseFlag } from '@/shared/types/audit';
import { TERM_TOKEN_SOURCE, TRANSFER_TERM_CODES } from '@/shared/academic/terms';

/** "FINA3303", "fina 3303", "FINA-3303" → "FINA 3303". Accepts Mills-style codes such as "BUSM 210M". */
export function normalizeCourseCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^\s*([A-Za-z]{2,4})\s*[-\s]?\s*(\d{4}[A-Za-z]?|\d{3}[A-Za-z]|\d{2}[A-Za-z]{2})\s*$/.exec(raw);
  return m ? `${m[1].toUpperCase()} ${m[2].toUpperCase()}` : null;
}

export function splitCourseCode(code: string): { subject: string; number: string } {
  const [subject, number] = code.split(' ');
  return { subject, number };
}

/** Numeric part of a course number ("4512" → 4512, "210M" → 210). */
export function courseNumberValue(number: string): number {
  return Number.parseInt(number.replace(/[^0-9]/g, ''), 10);
}

/** Words that look like subject codes in free text but never are ("MAY 2028", "FALL 2027"). */
export const NON_SUBJECT_WORDS = new Set([
  'MAY', 'JUNE', 'JULY', 'FALL', 'TERM', 'YEAR', 'PAGE', 'LINE', 'GPA', 'SH', 'ID', 'NUID', 'AND', 'OR', 'THE', 'FROM',
  'WITH', 'ANY', 'ALL', 'NOT', 'TAKE', 'ONLY', 'EACH', 'HRS', 'HOUR', 'TO', 'OF', 'IN', 'AT', 'BY', 'FOR', 'NO', 'OK', 'IP',
  'OPT', 'NA', 'CLASS', 'ROOM', 'UNIT', 'SUITE', 'APT', 'ZIP', 'CODE', 'CRN', 'SEC', 'BLDG', 'MIN', 'MAX', 'TOTAL', 'NEED',
  'SPR', 'SUM', 'AUG', 'DEC', 'JAN', 'FEB', 'MAR', 'APR', 'SEP', 'OCT', 'NOV', 'OVER', 'UNDER', 'ABOUT', 'THAN',
]);

/** Finds course codes ("FINA 4390", "FINA4390") in free text, skipping look-alikes such as "MAY 2028". */
export function findCourseCodes(text: string): string[] {
  const out: string[] = [];
  const re = /\b([A-Z]{2,4})\s?(\d{4})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (NON_SUBJECT_WORDS.has(m[1])) continue;
    const code = `${m[1]} ${m[2]}`;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

export const LETTER_GRADE_POINTS: Readonly<Record<string, number>> = {
  A: 4.0, 'A-': 3.667, 'B+': 3.333, B: 3.0, 'B-': 2.667, 'C+': 2.333, C: 2.0, 'C-': 1.667, 'D+': 1.333, D: 1.0, 'D-': 0.667, F: 0,
};

/** Every grade or grade-like code that can follow the semester hours on a DARS course line. */
export const GRADE_CODES = new Set([
  ...Object.keys(LETTER_GRADE_POINTS),
  'P', 'S', 'U', 'CR', 'NC', 'T', 'TR', 'TE', 'RT', 'IP', 'RG', 'W', 'WA', 'I', 'X', 'NE', 'NR', 'Z', 'AU',
]);

const FLAG_TOKENS: Record<string, DarsCourseFlag> = { RP: 'RP', '>X': '>X', R: 'R', '(R)': '(R)', '++': '++', '+': '+' };

export interface AttemptClassification {
  status: CourseStatus;
  countsTowardEarned: boolean;
  countsTowardInProgress: boolean;
  isTransfer: boolean;
}

/**
 * What a grade code means for credit, following the myPAWS legend and the Registrar's guidance:
 * RG/IP are in progress; T is transfer credit; RT is transfer credit still waiting on a final
 * transcript (it does not count toward graduation); >X marks an earlier attempt that lost its credit.
 */
export function classifyAttempt(grade: string | null, flags: DarsCourseFlag[], termCode: string | null): AttemptClassification {
  const transferTerm = termCode !== null && TRANSFER_TERM_CODES.has(termCode);
  if (flags.includes('>X')) return { status: 'SUPERSEDED', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: transferTerm };
  const g = grade?.toUpperCase() ?? null;
  if (g === null) {
    return transferTerm
      ? { status: 'TRANSFER', countsTowardEarned: true, countsTowardInProgress: false, isTransfer: true }
      : { status: 'PENDING_GRADE', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  }
  if (g === 'T' || g === 'TR' || g === 'TE') return { status: 'TRANSFER', countsTowardEarned: true, countsTowardInProgress: false, isTransfer: true };
  if (g === 'RT') return { status: 'PENDING_GRADE', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: true };
  if (g === 'IP' || g === 'RG') return { status: 'IN_PROGRESS', countsTowardEarned: false, countsTowardInProgress: true, isTransfer: transferTerm };
  if (g === 'F' || g === 'U' || g === 'NC') return { status: 'FAILED', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  if (g === 'W') return { status: 'WITHDRAWN', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  if (g === 'I' || g === 'X') return { status: 'INCOMPLETE', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  if (g === 'NE') return { status: 'NOT_ENROLLED', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  if (g === 'NR' || g === 'Z') return { status: 'PENDING_GRADE', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  if (g === 'AU') return { status: 'COMPLETED', countsTowardEarned: false, countsTowardInProgress: false, isTransfer: false };
  // Letter grades, P/S/CR pass grades, and WA (weighted average of legacy quarter courses).
  return { status: 'COMPLETED', countsTowardEarned: true, countsTowardInProgress: false, isTransfer: transferTerm };
}

/**
 * Whether `grade` satisfies a catalog "minimum grade of X" clause.
 * Returns null when the grade can't be compared (pass/fail, transfer): callers report those as
 * satisfied-with-a-note rather than guessing.
 */
export function meetsMinimumGrade(grade: string | null, minimum: string | null): boolean | null {
  if (!grade) return null;
  const g = grade.toUpperCase();
  if (!minimum) return !['F', 'U', 'NC', 'W', 'I', 'X', 'NE', 'NR', 'Z', 'RT', 'AU'].includes(g);
  const min = LETTER_GRADE_POINTS[minimum.toUpperCase()];
  const actual = LETTER_GRADE_POINTS[g];
  if (actual !== undefined && min !== undefined) return actual + 1e-9 >= min;
  if (['P', 'S', 'CR', 'T', 'TR', 'TE', 'WA'].includes(g)) return null;
  return false;
}

export interface ParsedCourseLine {
  termCode: string | null;
  courseCode: string;
  subject: string;
  number: string;
  credits: number;
  grade: string | null;
  flags: DarsCourseFlag[];
  title: string | null;
}

const COURSE_SOURCE = String.raw`([A-Z]{2,4})\s?(\d{4}[A-Z]?)`;
const CREDITS_SOURCE = String.raw`(\d{1,2}(?:\.\d{1,2})?)`;

/** term? course credits rest — the classic DARS layout. */
const DARS_COURSE_LINE = new RegExp(
  String.raw`^\s*(\+\s+)?(?:(${TERM_TOKEN_SOURCE})\s+)?((?:(?:RP|>X)\s+)*)${COURSE_SOURCE}\s+${CREDITS_SOURCE}(?=\s|$)\s*(.*)$`,
);

/** course title credits grade term? — tabular exports that lead with the course. */
const TABULAR_COURSE_LINE = new RegExp(
  String.raw`^\s*${COURSE_SOURCE}\s+(.+?)\s{2,}(\d{1,2}\.\d{1,2})\s+([A-Z][A-Z+-]?|>X)?\s*(${TERM_TOKEN_SOURCE}|(?:Fall|Spring|Summer(?:\s(?:1|2|I|II|Full))?)\s\d{4})?\s*$`,
  'i',
);

/** term-words course title credits grade — "Fall 2024  ACCT 1201  Financial Accounting  4.00  A-". */
const WORD_TERM_COURSE_LINE = new RegExp(
  String.raw`^\s*((?:Fall|Spring|Summer(?:\s(?:1|2|I|II|Full))?)\s\d{4})\s+${COURSE_SOURCE}\s+(.+?)\s{2,}(\d{1,2}\.\d{1,2})\s*([A-Z][A-Z+-]?)?\s*$`,
  'i',
);

function splitGradeFlagsTitle(rest: string): { grade: string | null; flags: DarsCourseFlag[]; title: string | null } {
  const tokens = rest.trim().split(/\s+/).filter(Boolean);
  const flags: DarsCourseFlag[] = [];
  let grade: string | null = null;
  let i = 0;
  while (i < tokens.length && tokens[i] in FLAG_TOKENS && tokens[i] !== '+') flags.push(FLAG_TOKENS[tokens[i++]]);
  if (i < tokens.length && GRADE_CODES.has(tokens[i].toUpperCase()) && tokens[i] === tokens[i].toUpperCase()) grade = tokens[i++].toUpperCase();
  while (i < tokens.length && tokens[i] in FLAG_TOKENS && tokens[i] !== '+' && tokens[i] !== '++') flags.push(FLAG_TOKENS[tokens[i++]]);
  let titleTokens = tokens.slice(i);
  if (titleTokens.length && titleTokens[titleTokens.length - 1] === '++') {
    flags.push('++');
    titleTokens = titleTokens.slice(0, -1);
  }
  const title = titleTokens.join(' ').trim();
  return { grade, flags, title: title || null };
}

/** Parses one course line, or returns null when the line is not a course line. */
export function parseCourseLine(line: string): ParsedCourseLine | null {
  const dars = DARS_COURSE_LINE.exec(line);
  if (dars) {
    const [, plus, term, preFlags, subject, number, creditsRaw, rest] = dars;
    const credits = Number.parseFloat(creditsRaw);
    if (!Number.isFinite(credits) || credits > 20) return null;
    const flags: DarsCourseFlag[] = [];
    if (plus) flags.push('+');
    for (const f of (preFlags ?? '').trim().split(/\s+/).filter(Boolean)) if (f in FLAG_TOKENS) flags.push(FLAG_TOKENS[f]);
    const tail = splitGradeFlagsTitle(rest ?? '');
    // Without a term, require a grade so that prose such as "ACCT1201 4 COURSES" is not mistaken for a course.
    if (!term && !tail.grade) return null;
    return {
      termCode: term ?? null,
      courseCode: `${subject} ${number}`,
      subject,
      number,
      credits,
      grade: tail.grade,
      flags: [...flags, ...tail.flags],
      title: tail.title,
    };
  }

  const words = WORD_TERM_COURSE_LINE.exec(line);
  if (words) {
    const [, term, subject, number, title, creditsRaw, grade] = words;
    return {
      termCode: term.replace(/\s+/g, ' '),
      courseCode: `${subject.toUpperCase()} ${number.toUpperCase()}`,
      subject: subject.toUpperCase(),
      number: number.toUpperCase(),
      credits: Number.parseFloat(creditsRaw),
      grade: grade ? grade.toUpperCase() : null,
      flags: [],
      title: title.trim(),
    };
  }

  const tabular = TABULAR_COURSE_LINE.exec(line);
  if (tabular) {
    const [, subject, number, title, creditsRaw, gradeOrFlag, term] = tabular;
    const flags: DarsCourseFlag[] = gradeOrFlag === '>X' ? ['>X'] : [];
    const grade = gradeOrFlag && gradeOrFlag !== '>X' && GRADE_CODES.has(gradeOrFlag.toUpperCase()) ? gradeOrFlag.toUpperCase() : null;
    return {
      termCode: term ? term.replace(/\s+/g, ' ') : null,
      courseCode: `${subject.toUpperCase()} ${number.toUpperCase()}`,
      subject: subject.toUpperCase(),
      number: number.toUpperCase(),
      credits: Number.parseFloat(creditsRaw),
      grade,
      flags,
      title: title.trim(),
    };
  }
  return null;
}
