/**
 * The transfer credit rules engine. Pure functions: given the rows the database lists for a course
 * and what the student told us (grade, term, credits, exam score), decide how likely the course is
 * to transfer and why. Every reason names the rule it comes from (T3, E1, ...), and the rule list
 * below says where each rule is published.
 *
 * Only the Registrar decides transfer credit, so verdicts say "likely", never "approved".
 */
import type { AuditTerm } from '@/shared/types/audit';
import { LETTER_GRADE_POINTS, meetsMinimumGrade } from '@/shared/academic/courses';
import { parseTerm, termForDate } from '@/shared/academic/terms';
import { CATALOG_URLS } from '@/shared/policy/nu-curriculum';
import { TRANSFER_DB_URL } from '@/features/transfer-credit/database/client';
import { compactCode } from '@/features/transfer-credit/courses';
import { examBoard } from '@/features/transfer-credit/schools';
import type { EquivalencyRow, Institution, NeuEquivalent } from '@/features/transfer-credit/types';

export const TRANSFER_SOURCES = {
  database: { title: "Transfer Credit Policies, NEU Transfer Equivalency Database", url: TRANSFER_DB_URL },
  admissions: {
    title: 'Northeastern Transfer Credit Policies 2026–2027 (Undergraduate Admissions)',
    url: 'https://admissions.northeastern.edu/wp-content/uploads/2026/07/Northeastern-Transfer-Credit-Policies.pdf',
  },
  catalog: { title: 'Undergraduate Catalog: Registration and Taking Courses (Transfer Credits for Current Students)', url: CATALOG_URLS.registration },
  nupath: { title: 'Undergraduate Catalog: NUpath Requirements', url: CATALOG_URLS.nupath },
  universitywide: { title: 'Undergraduate Catalog: Universitywide Requirements', url: CATALOG_URLS.universityRequirements },
} as const;

export interface TransferRule {
  id: string;
  text: string;
  source: keyof typeof TRANSFER_SOURCES;
}

/** Numbers the engine uses. Change them here when Northeastern changes the policy. */
export const TRANSFER_LIMITS = {
  minimumGrade: 'C',
  maxShFromTwoYear: 60,
  maxShTotal: 80,
  maxExamSh: 32,
  apMinimumScore: 4,
  ibHigherLevelMinimumScore: 5,
  liberalArtsMaxAgeYears: 10,
  mathScienceMaxAgeYears: 5,
  minimumNortheasternSh: 64,
  nupathTransferMax: 5,
} as const;

export const TRANSFER_RULES: readonly TransferRule[] = [
  { id: 'T1', text: 'Credit must be submitted on an official transcript from the other institution.', source: 'database' },
  { id: 'T2', text: 'At most 60 SH from two-year and 80 SH from four-year accredited institutions, or 80 SH from a combination of the two, can count toward a Northeastern degree.', source: 'database' },
  { id: 'T3', text: 'Only academic credit courses with a grade of C or higher can be accepted.', source: 'database' },
  { id: 'T4', text: 'Remedial, developmental, ESL, physical education and military courses do not transfer.', source: 'database' },
  { id: 'T5', text: 'When a course was repeated, only the most recent attempt is eligible.', source: 'database' },
  { id: 'T6', text: 'Credit is granted in semester hours, translated according to AACRAO standards (quarter hours convert at 2/3).', source: 'database' },
  { id: 'T7', text: 'Liberal arts courses taken more than 10 years ago, and math and science courses taken more than 5 years ago, are not considered.', source: 'database' },
  { id: 'T8', text: 'Students have up to one semester after matriculation to reconcile transfer credit.', source: 'database' },
  { id: 'T9', text: 'Courses not in the database have not been reviewed by a faculty member. New evaluations are done only for admitted students and need a full syllabus.', source: 'database' },
  { id: 'T10', text: 'Evaluations in the database are a guide and subject to change.', source: 'database' },
  { id: 'T11', text: 'Continuing students who want to take a course elsewhere and transfer it must get prior, documented approval from their college academic advisor.', source: 'database' },
  { id: 'E1', text: 'AP exams earn credit with a score of 4 or 5.', source: 'admissions' },
  { id: 'E2', text: 'IB Higher Level exams earn credit with a score of 5 or higher; Standard Level exams earn no credit.', source: 'admissions' },
  { id: 'E3', text: 'AP, IB and other advanced exams can earn up to 32 SH of advanced credit; scores must be sent directly by the exam board.', source: 'admissions' },
  { id: 'N1', text: 'Transfer and test credit carries the NUpath attributes of its Northeastern equivalent, for up to five of requirements 1–8 (ND, EI, IC, FQ, SI, AD, DD, ER), and never for CE, EX, WD or WI.', source: 'nupath' },
  { id: 'R1', text: 'At least 64 SH must be earned at Northeastern to receive a bachelor’s degree.', source: 'universitywide' },
];

export const ruleById = (id: string) => TRANSFER_RULES.find((r) => r.id === id);

export type Situation = 'PLANNING' | 'COMPLETED' | 'INCOMING' | 'EXAM';

export type Verdict =
  /** On file with a specific Northeastern equivalent, and nothing the student said rules it out. */
  | 'LIKELY_TRANSFERS'
  /** On file, but only as elective credit (XXXX 1990 etc.), which usually counts toward total hours only. */
  | 'LIKELY_ELECTIVE_ONLY'
  /** The database lists it as NO TRANSFER / NO AP CREDIT. */
  | 'DOES_NOT_TRANSFER'
  /** On file, but the student's grade, score, exam level or the course's age rules it out. */
  | 'NOT_ELIGIBLE'
  /** Not in the database: no faculty member has reviewed it yet. */
  | 'NOT_YET_REVIEWED'
  /** On file, but the answer depends on something the rows can't settle (dates, combinations, conflicts). */
  | 'NEEDS_REVIEW'
  /** The school itself isn't in the database. */
  | 'SCHOOL_NOT_FOUND'
  /** The database couldn't be reached and nothing was saved for this course. */
  | 'COULD_NOT_CHECK'
  /** The course name matched several listings (or none closely); ask the student which one. */
  | 'NEED_MORE_DETAIL';

export interface CourseClaim {
  course: string;
  grade?: string | null;
  /** When it was (or will be) taken: "Summer 1 2027", "Fall 2019". */
  term?: string | null;
  credits?: number | null;
  creditSystem?: 'SEMESTER' | 'QUARTER';
  score?: number | null;
  level?: 'HL' | 'SL' | null;
}

export interface EquivalentView {
  transfer_side: string;
  neu: Array<{ course: string | null; title: string | null; elective: boolean }>;
  nupath: string[];
  nupath_as_printed: string[];
  effective: string;
  current: boolean;
  /** Other courses that must be taken too for this row to apply. */
  together_with: string[];
}

export interface CourseVerdict {
  course: string;
  title: string | null;
  verdict: Verdict;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  equivalent: EquivalentView | null;
  /** Other rows worth knowing about, such as a combination that would earn a better equivalent. */
  alternatives: Array<EquivalentView & { note: string }>;
  reasons: string[];
  rules: string[];
  credits: { reported: number | null; semester_hours: number | null; note: string | null };
  needs_person: boolean;
}

export interface EvaluateInput {
  institution: Institution;
  situation: Situation;
  claim: CourseClaim;
  /** The course's title from the database's course list, if known. */
  title: string | null;
  /** Every other course the student named at the same school (for "A and B" combinations). */
  otherCourses: string[];
  /** Rows that mention the course. */
  rows: EquivalencyRow[];
  now: Date;
}

const MATH_SCIENCE_SUBJECTS = new Set(['MATH', 'PHYS', 'CHEM', 'BIOL', 'CS', 'DS', 'CY', 'ENVR', 'EEMB', 'EECE', 'ME', 'CIVE', 'CHME', 'BIOE', 'GE', 'MGSC', 'PHSC', 'BIOC', 'BIOT', 'MSCR', 'IE']);

function describeTransferSide(row: EquivalencyRow): string {
  return row.transferMode === 'ANY' ? `any one of ${row.transferCourses.join(', ')}` : row.transferCourses.join(' and ');
}

export function viewRow(row: EquivalencyRow, course: string): EquivalentView {
  const mine = compactCode(course);
  return {
    transfer_side: describeTransferSide(row),
    neu: row.neu.map((n) => ({ course: n.code ?? n.title, title: n.code ? n.title : null, elective: n.elective })),
    nupath: row.nupath,
    nupath_as_printed: row.nupathLabels,
    effective: row.effective.raw === '.' ? 'no dates listed' : row.effective.raw,
    current: row.effective.current,
    together_with: row.transferMode === 'ALL' ? row.transferCourses.filter((c) => compactCode(c) !== mine) : [],
  };
}

function termCovered(row: EquivalencyRow, term: AuditTerm | null): boolean {
  if (!term || term.year === null) return true;
  const from = row.effective.from ? parseTerm(row.effective.from) : null;
  const to = row.effective.to ? parseTerm(row.effective.to) : null;
  if (from && from.year !== null && term.sortKey < from.sortKey) return false;
  if (to && to.year !== null && term.sortKey > to.sortKey) return false;
  return true;
}

const neuKey = (neu: NeuEquivalent[]) => neu.map((n) => n.code ?? n.raw).sort().join('+');

function yearsBetween(term: AuditTerm, now: Date): number {
  const current = termForDate(now);
  return (current.sortKey - term.sortKey);
}

/** Semester hours from the credits the other school prints (quarter hours × 2/3). */
export function semesterHours(credits: number | null | undefined, system: 'SEMESTER' | 'QUARTER' = 'SEMESTER'): number | null {
  if (credits === null || credits === undefined || !Number.isFinite(credits) || credits <= 0) return null;
  return Math.round((system === 'QUARTER' ? (credits * 2) / 3 : credits) * 100) / 100;
}

export function evaluateCourse(input: EvaluateInput): CourseVerdict {
  const { claim, institution, situation } = input;
  const reasons: string[] = [];
  const rules = new Set<string>(['T10']);
  const term = claim.term ? parseTerm(claim.term) : null;
  const board = examBoard(institution.name);
  const credits = {
    reported: claim.credits ?? null,
    semester_hours: semesterHours(claim.credits, claim.creditSystem),
    note: claim.creditSystem === 'QUARTER' && claim.credits ? `${claim.credits} quarter hours convert to about ${semesterHours(claim.credits, 'QUARTER')} SH [T6].` : null,
  };
  if (credits.note) rules.add('T6');
  const base = { course: claim.course, title: input.title, credits };
  const done = (v: Omit<CourseVerdict, 'course' | 'title' | 'credits' | 'rules' | 'reasons' | 'needs_person'> & { needs_person?: boolean }): CourseVerdict => {
    const needs = v.needs_person ?? (v.confidence === 'LOW' || ['NEEDS_REVIEW', 'NOT_YET_REVIEWED', 'SCHOOL_NOT_FOUND', 'COULD_NOT_CHECK'].includes(v.verdict));
    return { ...base, ...v, reasons, rules: [...rules].sort(), needs_person: needs };
  };

  if (situation === 'PLANNING' || situation === 'COMPLETED') {
    rules.add('T11');
    reasons.push(
      situation === 'PLANNING'
        ? 'Before you register elsewhere, get prior, documented approval from your college academic advisor [T11].'
        : 'Courses taken elsewhere after you start at Northeastern need prior, documented approval from your college academic advisor; a petition filed afterward may not be approved [T11].',
    );
  }

  // ---------- nothing on file ----------
  if (!input.rows.length) {
    rules.add('T9');
    reasons.unshift(
      `${claim.course} at ${institution.name} isn't in the Transfer Equivalency Database, so no Northeastern faculty member has reviewed it yet [T9].`,
      situation === 'INCOMING' || situation === 'EXAM'
        ? 'After admission, submit the full syllabus through the Application Status Check so the department can evaluate it [T9].'
        : 'Your academic advisor can send the syllabus to the department for review as part of the prior-approval request [T9] [T11].',
    );
    return done({ verdict: 'NOT_YET_REVIEWED', confidence: 'LOW', equivalent: null, alternatives: [] });
  }

  // ---------- pick the row that applies ----------
  const covering = input.rows.filter((r) => termCovered(r, term));
  if (!covering.length) {
    reasons.unshift(
      `The database has ${input.rows.length === 1 ? 'an equivalency' : 'equivalencies'} for ${claim.course}, but none covers ${term?.label ?? 'that term'}; the Registrar decides which applies.`,
    );
    return done({ verdict: 'NEEDS_REVIEW', confidence: 'LOW', equivalent: null, alternatives: input.rows.map((r) => ({ ...viewRow(r, claim.course), note: `Effective ${r.effective.raw}` })) });
  }
  const others = new Set(input.otherCourses.map(compactCode));
  const mine = compactCode(claim.course);
  const fits = (r: EquivalencyRow) => r.transferMode === 'ANY' || r.transferCourses.every((c) => compactCode(c) === mine || others.has(compactCode(c)));
  const applicable = covering.filter(fits);
  const unmetCombos = covering.filter((r) => !fits(r));
  // Prefer combinations the student completes (they usually earn the specific course), then current rows.
  applicable.sort((a, b) => b.transferCourses.length - a.transferCourses.length || Number(b.effective.current) - Number(a.effective.current));
  // The database often repeats one combination in a different order; show each once. A combination
  // that earns the same courses as this course alone adds nothing, so it's dropped once a row applies.
  const seenCombos = new Set<string>();
  const soloResult = applicable.length ? neuKey(applicable[0].neu) : null;
  const alternatives = unmetCombos.flatMap((r) => {
    const key = `${[...r.transferCourses].map(compactCode).sort().join('+')}=>${neuKey(r.neu)}`;
    if (seenCombos.has(key) || neuKey(r.neu) === soloResult) return [];
    seenCombos.add(key);
    const view = viewRow(r, claim.course);
    return [{ ...view, note: `Taken together with ${view.together_with.join(' and ')}, these transfer as ${r.neu.map((n) => n.code ?? n.raw).join(' and ')}.` }];
  });

  if (!applicable.length) {
    reasons.unshift(`${claim.course} is on file only in combination with other courses, so on its own it hasn't been evaluated.`);
    return done({ verdict: 'NEEDS_REVIEW', confidence: 'LOW', equivalent: null, alternatives });
  }
  const distinct = new Set(applicable.filter((r) => r.transferCourses.length === applicable[0].transferCourses.length).map((r) => neuKey(r.neu)));
  if (distinct.size > 1 && !term) {
    reasons.unshift(`The database lists ${distinct.size} different equivalencies for ${claim.course}; which one applies depends on when you take it. Tell me the term to narrow it down.`);
    return done({ verdict: 'NEEDS_REVIEW', confidence: 'LOW', equivalent: null, alternatives: applicable.map((r) => ({ ...viewRow(r, claim.course), note: `Effective ${r.effective.raw}` })) });
  }
  const row = applicable[0];
  const equivalent = viewRow(row, claim.course);
  const neuNames = row.neu.map((n) => (n.code ? `${n.code}${n.title ? ` (${n.title})` : ''}` : n.raw)).join(' and ');

  if (row.neu.every((n) => n.noCredit)) {
    rules.add('T4');
    reasons.unshift(`The database lists ${describeTransferSide(row)} at ${institution.name} as "${row.neu[0].title ?? 'NO TRANSFER'}", so it doesn't earn Northeastern credit.`);
    return done({ verdict: 'DOES_NOT_TRANSFER', confidence: 'HIGH', equivalent, alternatives, needs_person: false });
  }

  const electiveOnly = row.neu.every((n) => n.elective || n.noCredit);
  reasons.unshift(
    `${describeTransferSide(row)} at ${institution.name} is on file as ${neuNames}${row.effective.raw !== '.' ? `, effective ${row.effective.raw}` : ''}.`,
  );
  if (electiveOnly) reasons.push('That is elective credit: it counts toward your total semester hours, but usually not toward a specific major or NUpath requirement unless the audit says otherwise.');
  if (equivalent.together_with.length) reasons.push(`This equivalency needs ${equivalent.together_with.join(' and ')} as well; the Registrar awards it once both are on your transcript.`);
  if (!row.effective.current && !term) reasons.push(`This equivalency ended (${row.effective.raw}); it applies only to courses taken in that window.`);

  let verdict: Verdict = electiveOnly ? 'LIKELY_ELECTIVE_ONLY' : 'LIKELY_TRANSFERS';
  let confidence: CourseVerdict['confidence'] = row.effective.current || term ? 'HIGH' : 'MEDIUM';
  const downgrade = (to: CourseVerdict['confidence']) => {
    if (to === 'LOW' || (to === 'MEDIUM' && confidence === 'HIGH')) confidence = to;
  };

  // ---------- exams ----------
  if (situation === 'EXAM' || board) {
    rules.add('E3');
    if (board === 'AP') {
      rules.add('E1');
      if (claim.score === null || claim.score === undefined) {
        reasons.push(`AP credit needs a score of ${TRANSFER_LIMITS.apMinimumScore} or 5 [E1]; tell me the score to confirm.`);
        downgrade('MEDIUM');
      } else if (claim.score < TRANSFER_LIMITS.apMinimumScore) {
        reasons.push(`A score of ${claim.score} is below the ${TRANSFER_LIMITS.apMinimumScore} that Northeastern requires for AP credit [E1].`);
        return done({ verdict: 'NOT_ELIGIBLE', confidence: 'HIGH', equivalent, alternatives, needs_person: false });
      } else reasons.push(`A score of ${claim.score} meets the 4-or-5 rule [E1].`);
    } else if (board === 'IB') {
      rules.add('E2');
      if (claim.level === 'SL') {
        reasons.push('IB Standard Level exams earn no credit at Northeastern [E2].');
        return done({ verdict: 'NOT_ELIGIBLE', confidence: 'HIGH', equivalent, alternatives, needs_person: false });
      }
      if (claim.score === null || claim.score === undefined || !claim.level) {
        reasons.push(`IB credit needs a Higher Level score of ${TRANSFER_LIMITS.ibHigherLevelMinimumScore} or higher [E2]; tell me the level and score to confirm.`);
        downgrade('MEDIUM');
      } else if (claim.score < TRANSFER_LIMITS.ibHigherLevelMinimumScore) {
        reasons.push(`A Higher Level score of ${claim.score} is below the ${TRANSFER_LIMITS.ibHigherLevelMinimumScore} Northeastern requires [E2].`);
        return done({ verdict: 'NOT_ELIGIBLE', confidence: 'HIGH', equivalent, alternatives, needs_person: false });
      } else reasons.push(`A Higher Level score of ${claim.score} meets the rule [E2].`);
    } else {
      reasons.push(`Minimum scores for ${institution.name} aren't in the database; the Office of Undergraduate Admissions sets them.`);
      downgrade('MEDIUM');
    }
    reasons.push('Scores must be sent to Northeastern directly by the exam board, and exam credit is capped at 32 SH [E3].');
    return done({ verdict, confidence, equivalent, alternatives });
  }

  // ---------- grade ----------
  rules.add('T3');
  const grade = claim.grade?.trim().toUpperCase() || null;
  if (grade) {
    const meets = meetsMinimumGrade(grade, TRANSFER_LIMITS.minimumGrade);
    if (['P', 'S', 'CR', 'PASS'].includes(grade)) {
      reasons.push('A pass/fail grade has no letter grade, and only courses with a C or higher can be accepted [T3].');
      return done({ verdict: 'NOT_ELIGIBLE', confidence: 'MEDIUM', equivalent, alternatives, needs_person: true });
    }
    if (meets === false || !(grade in LETTER_GRADE_POINTS)) {
      reasons.push(grade in LETTER_GRADE_POINTS ? `A grade of ${grade} is below the C-or-better minimum [T3].` : `A grade of ${grade} doesn't earn credit; only courses completed with a C or higher can be accepted [T3].`);
      return done({ verdict: 'NOT_ELIGIBLE', confidence: 'HIGH', equivalent, alternatives, needs_person: false });
    }
    reasons.push(`A ${grade} meets the C-or-better rule [T3].`);
  } else if (situation === 'PLANNING') {
    reasons.push('It will count only if you earn a C or better (a C- or a pass/fail grade won’t transfer) [T3].');
  } else {
    reasons.push('It needs a C or better to transfer [T3]; tell me the grade to confirm.');
    downgrade('MEDIUM');
  }

  // ---------- age of the course ----------
  if (term && term.year !== null) {
    const age = yearsBetween(term, input.now);
    const mathScience = row.neu.some((n) => n.code && MATH_SCIENCE_SUBJECTS.has(n.code.split(' ')[0]));
    const limit = mathScience ? TRANSFER_LIMITS.mathScienceMaxAgeYears : TRANSFER_LIMITS.liberalArtsMaxAgeYears;
    if (age > limit) {
      rules.add('T7');
      reasons.push(`It was taken about ${Math.floor(age)} years ago; ${mathScience ? 'math and science' : 'liberal arts'} courses older than ${limit} years aren't considered [T7].`);
      verdict = 'NOT_ELIGIBLE';
      confidence = 'MEDIUM';
      return done({ verdict, confidence, equivalent, alternatives, needs_person: true });
    }
    if (age > limit - 1) {
      rules.add('T7');
      reasons.push(`It's close to the ${limit}-year limit for ${mathScience ? 'math and science' : 'liberal arts'} courses [T7]; ask the Registrar how they count the date.`);
      downgrade('MEDIUM');
    }
  } else if (situation !== 'PLANNING') {
    reasons.push('Tell me when you took it: math and science courses older than 5 years, and other courses older than 10, aren’t considered [T7].');
    rules.add('T7');
    downgrade('MEDIUM');
  }

  return done({ verdict, confidence, equivalent, alternatives });
}

/** Verdict for a school that isn't in the database at all. */
export function schoolNotFound(claim: CourseClaim, schoolName: string, situation: Situation): CourseVerdict {
  return {
    course: claim.course,
    title: null,
    verdict: 'SCHOOL_NOT_FOUND',
    confidence: 'LOW',
    equivalent: null,
    alternatives: [],
    reasons: [
      `"${schoolName}" isn't in Northeastern's Transfer Equivalency Database, so none of its courses have been reviewed yet [T9].`,
      situation === 'INCOMING' || situation === 'EXAM'
        ? 'After admission, send the official transcript and full syllabi through the Application Status Check for evaluation [T1] [T9].'
        : 'Ask your college academic advisor for prior approval; they can have the course reviewed from its syllabus [T11].',
    ],
    rules: ['T1', 'T9', 'T10', 'T11'],
    credits: { reported: claim.credits ?? null, semester_hours: semesterHours(claim.credits, claim.creditSystem), note: null },
    needs_person: true,
  };
}
