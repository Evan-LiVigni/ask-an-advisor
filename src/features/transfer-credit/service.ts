/**
 * check_transfer_credit, end to end: find the school, find the course, read its department (saved
 * copy first, live site second), run the rules, add the audit impact, and draft an advisor email
 * when a person needs to weigh in. The chat tool and the Transfer tab's API route both call this.
 */
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import { parseTerm, termForDate } from '@/shared/academic/terms';
import { TRANSFER_DB_URL } from '@/features/transfer-credit/database/client';
import { getDepartment, getInstitutions, getSchool, type LookupOptions, type LookupProblem } from '@/features/transfer-credit/database/lookup';
import { departmentFor, matchListing, rowsForCourse } from '@/features/transfer-credit/courses';
import { examBoard, findSchool } from '@/features/transfer-credit/schools';
import { evaluateCourse, ruleById, schoolNotFound, TRANSFER_SOURCES, type CourseClaim, type CourseVerdict, type Situation, type TransferRule } from '@/features/transfer-credit/rules';
import { auditImpact, type AuditImpact } from '@/features/transfer-credit/audit-impact';
import { buildAdvisorHandoff, type AdvisorHandoff } from '@/features/transfer-credit/handoff';
import type { Institution, SchoolRecord, TransferCourseListing } from '@/features/transfer-credit/types';

export interface CheckInput {
  school: string;
  courses: CourseClaim[];
  situation?: Situation | null;
  chatQuestions?: string[];
}

export interface CourseResult extends CourseVerdict {
  /** The database's own spelling of the course, when it was found. */
  listed_as: string | null;
  department: string | null;
  course_candidates?: TransferCourseListing[];
  impact?: AuditImpact;
}

export interface CheckResult {
  school: Institution | null;
  school_candidates: Institution[];
  situation: Situation;
  results: CourseResult[];
  source: { title: string; url: string; checked_on: string | null; live: boolean; stale: boolean };
  problem: LookupProblem | null;
  advisor_handoff: AdvisorHandoff | null;
  rules: Array<TransferRule & { source_title: string; source_url: string }>;
  needs_person: boolean;
}

export interface CheckDeps {
  audit: ParsedDegreeAudit | null;
  catalog: CourseCatalog;
  lookup: LookupOptions;
}

const MAX_COURSES = 6;

function citeRules(ids: Iterable<string>): CheckResult['rules'] {
  return [...new Set(ids)]
    .map((id) => ruleById(id))
    .filter((r): r is TransferRule => Boolean(r))
    .map((r) => ({ ...r, source_title: TRANSFER_SOURCES[r.source].title, source_url: TRANSFER_SOURCES[r.source].url }));
}

function couldNotCheck(claim: CourseClaim, problem: LookupProblem | null): CourseResult {
  return {
    course: claim.course,
    title: null,
    listed_as: null,
    department: null,
    verdict: 'COULD_NOT_CHECK',
    confidence: 'LOW',
    equivalent: null,
    alternatives: [],
    reasons: [problem?.message ?? "Northeastern's transfer database couldn't be checked.", `You can look it up yourself at ${TRANSFER_DB_URL} (choose the school, then the department).`],
    rules: ['T10'],
    credits: { reported: claim.credits ?? null, semester_hours: null, note: null },
    needs_person: true,
  };
}

function defaultSituation(input: CheckInput, institution: Institution | null, now: Date): Situation {
  if (institution && examBoard(institution.name)) return 'EXAM';
  if (input.situation) return input.situation;
  const current = termForDate(now).sortKey;
  if (input.courses.some((c) => (parseTerm(c.term)?.sortKey ?? 0) > current)) return 'PLANNING';
  return input.courses.some((c) => c.grade) ? 'COMPLETED' : 'PLANNING';
}

export async function checkTransferCredit(input: CheckInput, deps: CheckDeps): Promise<CheckResult> {
  const claims = input.courses.slice(0, MAX_COURSES);
  const empty = (situation: Situation, extra: Partial<CheckResult>): CheckResult => ({
    school: null,
    school_candidates: [],
    situation,
    results: [],
    source: { title: 'NEU Transfer Equivalency Database', url: TRANSFER_DB_URL, checked_on: null, live: false, stale: false },
    problem: null,
    advisor_handoff: null,
    rules: citeRules(['T9', 'T10']),
    needs_person: false,
    ...extra,
  });

  const list = await getInstitutions(deps.lookup);
  if (!list.institutions.length) {
    const situation = input.situation ?? 'PLANNING';
    const results = claims.map((c) => couldNotCheck(c, list.problem));
    return empty(situation, { results, problem: list.problem, needs_person: true, advisor_handoff: buildAdvisorHandoff({ situation, schoolName: input.school, courses: results.map((v, i) => ({ claim: claims[i], verdict: v })), checkedOn: null, chatQuestions: input.chatQuestions }) });
  }

  const found = findSchool(input.school, list.institutions);
  if (!found.match) {
    const situation = defaultSituation(input, null, deps.lookup.now);
    if (found.candidates.length) return empty(situation, { school_candidates: found.candidates });
    const results: CourseResult[] = claims.map((c) => ({ ...schoolNotFound(c, input.school, situation), listed_as: null, department: null }));
    return empty(situation, {
      results,
      rules: citeRules(results.flatMap((r) => r.rules)),
      needs_person: true,
      advisor_handoff: buildAdvisorHandoff({ situation, schoolName: input.school, courses: results.map((v, i) => ({ claim: claims[i], verdict: v })), checkedOn: list.provenance.readOn, chatQuestions: input.chatQuestions }),
    });
  }

  const institution = found.match;
  const situation = defaultSituation(input, institution, deps.lookup.now);
  const school = await getSchool(institution, deps.lookup);
  let record: SchoolRecord = school.record;
  let problem: LookupProblem | null = school.problem;
  const readDates: string[] = [];
  let usedLive = school.provenance.live;
  let usedStale = false;

  if (!record.listedOn && !record.rows.length) {
    const results = claims.map((c) => couldNotCheck(c, school.problem));
    return empty(situation, {
      school: institution,
      results,
      problem,
      needs_person: true,
      advisor_handoff: buildAdvisorHandoff({ situation, schoolName: institution.name, courses: results.map((v, i) => ({ claim: claims[i], verdict: v })), checkedOn: null, chatQuestions: input.chatQuestions }),
    });
  }

  // Match every course first, so "ACC101 and ACC102" combinations can see each other.
  const matches = claims.map((claim) => ({ claim, m: matchListing(claim.course, record.courses) }));
  const listedCodes = matches.map((x) => x.m.match?.code ?? x.claim.course);

  const results: CourseResult[] = [];
  for (const [i, { claim, m }] of matches.entries()) {
    if (!m.match && m.candidates.length) {
      results.push({
        course: claim.course,
        title: null,
        listed_as: null,
        department: null,
        verdict: 'NEED_MORE_DETAIL',
        confidence: 'LOW',
        equivalent: null,
        alternatives: [],
        reasons: [`"${claim.course}" could mean several courses listed for ${institution.name}; ask the student which one (see course_candidates).`],
        rules: [],
        credits: { reported: claim.credits ?? null, semester_hours: null, note: null },
        needs_person: false,
        course_candidates: m.candidates,
      });
      continue;
    }
    const listed = m.match;
    const code = listed?.code ?? claim.course;
    const dept = listed ? departmentFor(listed.code, record.departments) : null;
    // The course's department when its code shows it ("ECO201" → ECO); otherwise (exam boards such as
    // AP, whose "courses" are exam names) departments already known to list it, then the rest.
    const savedHits = [...new Set(rowsForCourse(record.rows, code).map((r) => r.department))];
    const departments = !listed ? [] : dept ? [dept] : [...new Set([...savedHits, ...record.departments])].slice(0, 6);
    let rows: typeof record.rows = [];
    let readAny = false;
    for (const d of departments) {
      const res = await getDepartment(record, d, deps.lookup);
      record = res.record;
      if (res.problem) problem = res.problem;
      if (res.rows !== null) {
        readAny = true;
        usedLive ||= res.provenance.live;
        usedStale ||= res.provenance.stale;
        rows = rowsForCourse(res.rows, code);
        if (rows.length) {
          if (res.provenance.readOn) readDates.push(res.provenance.readOn);
          break;
        }
      }
    }
    if (listed && !readAny) {
      results.push(couldNotCheck(claim, problem));
      continue;
    }
    const verdict = evaluateCourse({
      institution,
      situation,
      claim: { ...claim, course: code },
      title: listed?.title ?? null,
      otherCourses: listedCodes.filter((_, j) => j !== i),
      rows,
      now: deps.lookup.now,
    });
    const result: CourseResult = { ...verdict, course: claim.course, listed_as: listed?.code ?? null, department: rows[0]?.department ?? dept };
    const neuCodes = verdict.equivalent?.neu.map((n) => n.course).filter((c): c is string => Boolean(c) && /^[A-Z]{2,4} \d{4}/.test(c ?? '')) ?? [];
    if (deps.audit && neuCodes.length && (verdict.verdict === 'LIKELY_TRANSFERS' || verdict.verdict === 'LIKELY_ELECTIVE_ONLY')) {
      result.impact = auditImpact({
        audit: deps.audit,
        catalog: deps.catalog,
        neuCodes,
        nupath: verdict.equivalent?.nupath as AuditImpact['nupath']['carries'],
        electiveOnly: verdict.verdict === 'LIKELY_ELECTIVE_ONLY',
        semesterHours: verdict.credits.semester_hours,
        schoolName: institution.name,
      });
      if (result.impact.already_on_audit.length) result.confidence = result.confidence === 'HIGH' ? 'MEDIUM' : result.confidence;
    }
    results.push(result);
  }

  const checkedOn = readDates.length ? readDates.sort()[0] : record.listedOn;
  const needsPerson = results.some((r) => r.needs_person);
  const ruleIds = results.flatMap((r) => [...r.rules, ...(r.impact?.notes.join(' ').match(/\b[TRNE]\d+\b/g) ?? [])]);
  return {
    school: institution,
    school_candidates: [],
    situation,
    results,
    source: { title: `NEU Transfer Equivalency Database: ${institution.name}`, url: TRANSFER_DB_URL, checked_on: checkedOn, live: usedLive, stale: usedStale },
    problem,
    advisor_handoff: needsPerson
      ? buildAdvisorHandoff({ situation, schoolName: institution.name, courses: results.map((r, i) => ({ claim: claims[i], verdict: r })), checkedOn, chatQuestions: input.chatQuestions })
      : null,
    rules: citeRules(ruleIds),
    needs_person: needsPerson,
  };
}
