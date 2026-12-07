/**
 * What the /api/class-openings routes do, kept out of the route files so it can be tested.
 * Server only (it uses the live service). The response shapes are in types.ts / view types below.
 */
import { parseTerm } from '@/shared/academic/terms';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { RequirementFill, Weekday } from '@/shared/types/plan';
import { addNupathCandidates, buildCandidates, type Candidate, type CandidateSource } from '@/features/class-openings/candidates';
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
  const result = buildSchedules(inputs, pool.slots, req.prefs);
  await deps.service.addInstructors(req.term, result.options.flatMap((o) => o.courses.map((c) => c.section)), deps.signal);

  const reports = new Map(result.courses.map((r) => [r.course, r]));
  if (coopTerm) base.warnings.push(`You listed ${termLabel} as a co-op term. Taking more than 4 SH while on full-time co-op needs a petition approved before the term starts.`);
  return {
    ...base,
    checkedAt: live?.checkedAt ?? new Date().toISOString(),
    source: live?.source ?? 'BANNER',
    problem: live?.problem ?? null,
    candidates: inputs
      .map(({ candidate: c }) => {
        const r = reports.get(c.course);
        return { course: c.course, title: c.title, credits: c.credits, why: c.why, countsToward: c.countsToward, source: c.source, outcome: r?.outcome ?? 'NOT_OFFERED', detail: r?.detail ?? 'Not offered this term.', usable: r?.usable ?? 0, total: r?.total ?? 0 };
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

const OUTCOME_ORDER: CourseOutcome[] = ['SCHEDULED', 'NOT_CHOSEN', 'NO_FIT', 'FULL', 'OTHER_CAMPUS', 'NOT_OFFERED', 'NOT_NEEDED'];
const outcomeRank = (o: CourseOutcome) => OUTCOME_ORDER.indexOf(o);
