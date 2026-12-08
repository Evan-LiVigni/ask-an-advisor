/**
 * What the /api/class-openings routes do, kept out of the route files so it can be tested.
 * Server only (it uses the live service). The response shapes are in types.ts / view types below.
 */
import { parseTerm } from '@/shared/academic/terms';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { RequirementFill, Weekday } from '@/shared/types/plan';
import { auditPrereqRecords } from '@/features/degree-audit/tools/records';
import { addNupathCandidates, buildCandidates, planRecords, type Candidate, type CandidateSource } from '@/features/class-openings/candidates';
import type { RestrictionStudent, SectionDetails } from '@/features/class-openings/banner/section-details';
import { standingForEarnedSh } from '@/shared/policy/nu-curriculum';
import { judgeSection, missingText } from '@/features/class-openings/eligibility';
import { BANNER_CAMPUS_CODE } from '@/features/class-openings/banner/parse';
import { buildSchedules, type CourseOutcome, type SchedulePrefs, type ScheduleStats } from '@/features/class-openings/scheduler';
import type { ClassOpeningsService } from '@/features/class-openings/service';
import type { LiveSection, LiveSource } from '@/features/class-openings/types';

export const CAMPUSES = Object.keys(BANNER_CAMPUS_CODE).filter((c) => c !== 'Online');

export interface ScheduleCourseView {
  course: string;
  title: string | null;
  credits: number;
  why: string;
  fills: RequirementFill[];
  nupath: string[];
  checkPrerequisites: boolean;
  section: LiveSection;
}

export interface ScheduleOptionView {
  id: string;
  label: string;
  reason: string;
  credits: number;
  stats: ScheduleStats;
  warnings: string[];
  courses: ScheduleCourseView[];
}

export interface CandidateView {
  course: string;
  title: string | null;
  credits: number;
  why: string;
  countsToward: RequirementFill[];
  source: CandidateSource;
  outcome: CourseOutcome;
  detail: string;
  usable: number;
  total: number;
}

export interface ScheduleResponse {
  term: string;
  termLabel: string;
  checkedAt: string | null;
  source: LiveSource | null;
  problem: string | null;
  usedAudit: boolean;
  coopTerm: boolean;
  prefs: SchedulePrefs;
  candidates: CandidateView[];
  options: ScheduleOptionView[];
  warnings: string[];
  notes: string[];
}

const DEFAULT_PREFS: SchedulePrefs = {
  targetCredits: 16,
  earliestStart: null,
  latestEnd: null,
  daysOff: [],
  allowWaitlist: false,
  campuses: ['Boston'],
  includeOnline: false,
  maxOptions: 4,
};

const clockOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 24 * 60 ? v : null);

export function readPrefs(raw: unknown): SchedulePrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const target = typeof o.targetCredits === 'number' && Number.isFinite(o.targetCredits) ? Math.round(o.targetCredits) : DEFAULT_PREFS.targetCredits;
  const campus = typeof o.campus === 'string' && CAMPUSES.includes(o.campus) ? o.campus : 'Boston';
  const daysOff = Array.isArray(o.daysOff) ? [...new Set(o.daysOff.filter((d): d is Weekday => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 5))] : [];
  return {
    targetCredits: Math.min(20, Math.max(4, target)),
    earliestStart: clockOrNull(o.earliestStart),
    latestEnd: clockOrNull(o.latestEnd),
    daysOff: daysOff.length >= 5 ? [] : daysOff,
    allowWaitlist: o.allowWaitlist === true,
    campuses: [campus],
    includeOnline: o.includeOnline === true,
    maxOptions: 4,
  };
}

const courseList = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string').slice(0, max) : []);

export interface ScheduleRequest {
  term: string;
  prefs: SchedulePrefs;
  include: string[];
  exclude: string[];
  fresh: boolean;
}

export function readScheduleRequest(body: Record<string, unknown>): ScheduleRequest | null {
  const term = typeof body.term === 'string' && /^\d{6}$/.test(body.term) ? body.term : null;
  if (!term) return null;
  return { term, prefs: readPrefs(body.prefs), include: courseList(body.include, 8), exclude: courseList(body.exclude, 60), fresh: body.fresh === true };
}

/** Candidates from the audit → live sections → NUpath top-up → schedule options. */
export async function buildScheduleResponse(
  req: ScheduleRequest,
  deps: { audit: ParsedDegreeAudit | null; context: StudentContext | null; catalog: CourseCatalog; service: ClassOpeningsService; signal?: AbortSignal },
): Promise<ScheduleResponse> {
  const termLabel = parseTerm(req.term)?.label ?? req.term;
  const pool = buildCandidates(deps.audit, deps.catalog, { termLabel, huskyPlan: deps.context?.huskyPlan, include: req.include, exclude: req.exclude });
  const coopTerm = Boolean(deps.context?.coopTerms.some((t) => parseTerm(t)?.label === termLabel));
  const base: ScheduleResponse = {
    term: req.term,
    termLabel,
    checkedAt: null,
    source: null,
    problem: null,
    usedAudit: Boolean(deps.audit),
    coopTerm,
    prefs: req.prefs,
    candidates: [],
    options: [],
    warnings: [],
    notes: [...pool.notes],
  };
  if (!pool.candidates.length && !pool.nupathGaps.length) {
    base.notes.push(deps.audit ? 'Your audit has no open course requirements left to schedule. Add courses by hand to build a schedule.' : 'Add at least one course to build a schedule.');
    return base;
  }

  const campus = req.prefs.campuses[0] ?? null;
  const [live, ...nupathResults] = await Promise.all([
    pool.candidates.length ? deps.service.lookup(req.term, pool.candidates.map((c) => c.course), { signal: deps.signal, fresh: req.fresh }) : Promise.resolve(null),
    ...pool.nupathGaps.slice(0, 4).map((gap) => deps.service.sectionsWithNupath(req.term, gap.nupath!, campus, deps.signal).catch(() => [] as LiveSection[])),
  ]);
  const nupathSections = nupathResults.flat();
  const added: Candidate[] = deps.audit && nupathSections.length ? addNupathCandidates(pool, nupathSections, deps.audit, deps.catalog, termLabel) : [];

  const inputs = [
    ...pool.candidates.map((candidate) => ({ candidate, sections: live?.courses.find((o) => o.course === candidate.course)?.sections ?? [] })),
    ...added.map((candidate) => ({ candidate, sections: nupathSections.filter((s) => s.course === candidate.course) })),
  ];
  const blocked = new Map<string, string>();
  const result = await buildCheckedSchedules(inputs, pool.slots, req, deps, termLabel, blocked);
  await deps.service.addInstructors(req.term, result.options.flatMap((o) => o.courses.map((c) => c.section)), deps.signal);

  const reports = new Map(result.courses.map((r) => [r.course, r]));
  for (const [course, reason] of blocked) reports.set(course, { course, outcome: 'NOT_ELIGIBLE', detail: reason, usable: 0, total: inputs.find((i) => i.candidate.course === course)?.sections.length ?? 0 });
  if (coopTerm) {
    base.warnings.push(
      req.prefs.targetCredits > 4
        ? `You listed ${termLabel} as a co-op term. Taking more than 4 SH while on full-time co-op needs a petition approved before the term starts; set Load to 4 SH for a single course.`
        : `You listed ${termLabel} as a co-op term. One 4 SH course is allowed alongside full-time co-op; more needs an approved petition.`,
    );
  }
  return {
    ...base,
    checkedAt: live?.checkedAt ?? new Date().toISOString(),
    source: live?.source ?? 'BANNER',
    problem: live?.problem ?? null,
    candidates: inputs
      .map(({ candidate: c, sections }) => {
        const r = reports.get(c.course);
        return { course: c.course, title: c.title ?? (sections.find((x) => x.title)?.title || null), credits: c.credits, why: c.why, countsToward: c.countsToward, source: c.source, outcome: r?.outcome ?? 'NOT_OFFERED', detail: r?.detail ?? 'Not offered this term.', usable: r?.usable ?? 0, total: r?.total ?? 0 };
      })
      .sort((a, b) => outcomeRank(a.outcome) - outcomeRank(b.outcome)),
    options: result.options.map((o) => ({
      id: o.id,
      label: o.label,
      reason: o.reason,
      credits: o.credits,
      stats: o.stats,
      warnings: o.warnings,
      courses: o.courses.map((c) => ({
        course: c.candidate.course,
        title: c.candidate.title ?? c.section.title,
        credits: c.candidate.credits || c.section.credits || 4,
        why: c.candidate.why,
        fills: c.fills,
        nupath: [...new Set([...c.candidate.nupath, ...c.section.nupath])],
        checkPrerequisites: c.candidate.checkPrerequisites,
        section: c.section,
      })),
    })),
    warnings: [...base.warnings, ...result.warnings],
  };
}

const OUTCOME_ORDER: CourseOutcome[] = ['SCHEDULED', 'NOT_CHOSEN', 'NO_FIT', 'FULL', 'NOT_ELIGIBLE', 'OTHER_CAMPUS', 'NOT_OFFERED', 'NOT_NEEDED'];

type ScheduleInputs = Array<{ candidate: Candidate; sections: LiveSection[] }>;

/**
 * Builds the options, then asks Banner about any chosen course the catalog couldn't check. A course
 * whose prerequisites aren't met, or a section limited to other majors, another college or a
 * different class standing, is dropped and the options are rebuilt, up to three times. Courses the student added stay
 * in, with a warning. `blocked` collects the dropped courses and why.
 */
async function buildCheckedSchedules(
  inputs: ScheduleInputs,
  slots: Parameters<typeof buildSchedules>[1],
  req: ScheduleRequest,
  deps: { audit: ParsedDegreeAudit | null; context: StudentContext | null; service: ClassOpeningsService; signal?: AbortSignal },
  termLabel: string,
  blocked: Map<string, string>,
): Promise<ReturnType<typeof buildSchedules>> {
  let working = inputs;
  let result = buildSchedules(working, slots, req.prefs);
  const ask = deps.service.sectionDetails?.bind(deps.service);
  if (!ask || !deps.audit) return result;
  const records = [...auditPrereqRecords(deps.audit), ...planRecords(deps.context?.huskyPlan, termLabel)];
  const target = parseTerm(termLabel)?.sortKey ?? null;
  const student: RestrictionStudent = {
    programs: deps.audit.header.majors.length ? deps.audit.header.majors : [deps.audit.header.degree ?? ''],
    college: deps.audit.header.college ?? null,
    standing: standingForEarnedSh(deps.audit.credits.earned),
  };
  const seen = new Set<string>();
  const badSections = new Set<string>();
  const restrictedWhy = new Map<string, string>();
  const extraWarnings: string[] = [];

  for (let round = 0; round < 3; round += 1) {
    const toCheck = new Map<string, Candidate>();
    for (const o of result.options) {
      for (const c of o.courses) {
        const cand = c.candidate;
        if (seen.has(c.section.crn) || (!cand.checkPrerequisites && cand.source !== 'NUPATH_SEARCH')) continue;
        toCheck.set(c.section.crn, cand);
      }
    }
    if (!toCheck.size) break;
    const details = await ask(req.term, [...toCheck.keys()], deps.signal).catch(() => new Map<string, SectionDetails>());
    let changed = false;
    for (const [crn, cand] of toCheck) {
      seen.add(crn);
      const d = details.get(crn);
      if (!d) continue;
      const verdict = judgeSection(d, records, target, student);
      if (verdict.prerequisites === 'NOT_SATISFIED') {
        if (cand.source === 'ADDED') {
          extraWarnings.push(`${cand.course}: ${missingText(verdict.missing)} You added it, so it stays in; check with your advisor.`);
          cand.checkPrerequisites = false;
        } else {
          blocked.set(cand.course, missingText(verdict.missing));
          changed = true;
        }
        continue;
      }
      if (verdict.restricted) {
        if (cand.source === 'ADDED') {
          extraWarnings.push(`${cand.course} (CRN ${crn}): ${verdict.restricted} You added it, so it stays in; check with your advisor.`);
        } else {
          badSections.add(crn);
          restrictedWhy.set(cand.course, verdict.restricted);
          changed = true;
          continue;
        }
      }
      if (verdict.prerequisites !== 'NEEDS_MANUAL_CHECK' && cand.checkPrerequisites) {
        cand.checkPrerequisites = false;
        if (cand.eligibility !== 'ADDED') cand.eligibility = verdict.prerequisites === 'SATISFIED' || verdict.prerequisites === 'NONE' ? 'ELIGIBLE_NOW' : 'ELIGIBLE_AFTER_IN_PROGRESS';
        cand.why = cand.why.replace(' Check its prerequisites before registering.', verdict.prerequisites === 'NONE' ? ' No prerequisites.' : " Prerequisites checked in Northeastern's class search.");
      }
    }
    if (!changed) break;
    working = inputs
      .filter((i) => !blocked.has(i.candidate.course))
      .map((i) => ({ candidate: i.candidate, sections: i.sections.filter((s) => !badSections.has(s.crn)) }));
    // A course whose every section is closed to this student by a restriction can't be taken this term.
    for (const i of working) {
      const why = restrictedWhy.get(i.candidate.course);
      if (why && i.sections.length === 0 && !blocked.has(i.candidate.course)) blocked.set(i.candidate.course, why);
    }
    result = buildSchedules(working.filter((i) => !blocked.has(i.candidate.course)), slots, req.prefs);
  }
  if (extraWarnings.length) result = { ...result, warnings: [...result.warnings, ...extraWarnings] };
  return result;
}
const outcomeRank = (o: CourseOutcome) => OUTCOME_ORDER.indexOf(o);
