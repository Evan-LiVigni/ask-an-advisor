/**
 * Change of major: current audit ↔ what-if audit.
 *
 * A myPAWS "what-if" audit ("Select a Different Program" → "Run Different Program") re-sorts the
 * student's own course history into another program's requirements. Comparing it with the audit for
 * the declared program answers the three questions a student brings to an advisor:
 *
 *   1. Which of my courses still count?  Each course attempt is matched across the two audits and
 *      sorted by where the what-if audit applies it: a program requirement, or only general electives.
 *   2. What would I have left?           The what-if audit's open requirements, each with its options,
 *                                        marked when the same requirement is already open today.
 *   3. Does it take longer?              Semester hours to finish under each program, with the same
 *                                        estimate on both sides so the difference is fair.
 *
 * DARS decides where every course lands; this module only reads both audits and lines them up. No
 * file system, no network, no AI model. Arithmetic happens here so the chat never does it.
 */
import type { AuditCourse, NeedsSummary, ParsedDegreeAudit, RequirementBlock, RequirementCategory } from '@/shared/types/audit';
import { describePattern } from '@/shared/academic/patterns';
import { collectOpenItems, type OpenItem } from '@/features/degree-audit/tools/records';
import { CREDIT_RULES } from '@/shared/policy/nu-curriculum';
import { prettyTitle } from '@/shared/format';
import { catalogSourceOf } from '@/features/change-major/catalog/estimate';

/* ------------------------------------------------------------------------------------------------
 * Result shapes
 * ---------------------------------------------------------------------------------------------- */

/** Requirement categories that belong to a program (not NUpath, totals, GPA or free electives). */
const PROGRAM_CATEGORIES: ReadonlySet<RequirementCategory> = new Set(['MAJOR', 'CONCENTRATION', 'MINOR', 'COOP', 'UNIVERSITY', 'OTHER']);

export interface RequirementRef {
  id: string;
  /** "Economics Major Requirements: Statistics" */
  name: string;
  category: RequirementCategory;
}

export interface ProgramSide {
  program: string;
  programCode: string | null;
  college: string | null;
  catalogYear: string | null;
  concentrations: string[];
  minors: string[];
  isSample: boolean;
  confidence: ParsedDegreeAudit['parseReport']['confidence'];
  credits: { required: number; earned: number; inProgress: number; remaining: number };
  /** SH the open program requirements still need (estimated at 4 SH a course where the audit counts courses). */
  openRequirementSh: number;
  /** max(remaining total hours, open program requirement hours). Same formula on both sides. */
  estimatedShToFinish: number;
  /** NUpath codes still open on this audit. */
  openNupath: string[];
  /** Set when this side was estimated from the online catalog instead of read from a what-if audit. */
  fromCatalog: { url: string; edition: string | null } | null;
}

export type CourseFate = 'STILL_COUNTS' | 'BECOMES_ELECTIVE' | 'NOT_APPLIED';

export interface CourseMove {
  course: string;
  title: string | null;
  term: string | null;
  credits: number;
  grade: string | null;
  inProgress: boolean;
  /** Program requirements this attempt fills on the current audit. */
  currentRoles: RequirementRef[];
  /** Program requirements it would fill on the what-if audit. */
  whatIfRoles: RequirementRef[];
  /** NUpath codes it covers on the what-if audit (NUpath carries over between programs). */
  nupath: string[];
  fate: CourseFate;
  /** It counts toward the current program but only as a general elective (or nothing) after the switch. */
  losesProgramCredit: boolean;
}

export interface OpenRequirement {
  id: string;
  name: string;
  category: RequirementCategory;
  needs: string | null;
  /** In-progress courses finish it; nothing new to take. */
  inProgress: boolean;
  estimatedSh: number;
  /** Course options as the audit prints them ("ECON 2315", "ECON 3000-3999"). */
  options: string[];
  /** The same requirement is also open on the current audit (shared NUpath or university requirements). */
  alsoOpenNow: boolean;
}

export interface ProgramComparison {
  current: ProgramSide;
  whatIf: ProgramSide;
  sameProgram: boolean;
  /** How many course attempts appear on both audits. Low numbers mean the two files aren't the same student. */
  recordMatch: { matched: number; current: number; whatIf: number; ratio: number };
  courses: {
    stillCount: CourseMove[];
    becomeElectives: CourseMove[];
    notApplied: CourseMove[];
  };
  totals: {
    /** SH of finished and in-progress work that fills a requirement in the new program. */
    shStillCounting: number;
    /** SH that counted toward the current program and would only be general electives. */
    shLosingProgramCredit: number;
  };
  /** What the new program still needs, in audit order. */
  newProgramOpen: OpenRequirement[];
  /** Requirements open today that the new program doesn't have. */
  leftBehind: OpenRequirement[];
  impact: {
    /** whatIf.estimatedShToFinish − current.estimatedShToFinish */
    extraSh: number;
    extraCourses: number;
    /** Extra full-time semesters at the standard load (16 SH); 0 when the switch doesn't add hours. */
    extraSemesters: number;
    direction: 'LONGER' | 'SAME' | 'SHORTER';
    explanation: string;
  };
  warnings: string[];
}

/* ------------------------------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------------------------- */

const round2 = (n: number): number => Math.round(n * 100) / 100;
const norm = (s: string): string => s.toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/[^A-Z0-9]+/g, ' ').trim();
const counts = (c: AuditCourse): boolean => c.countsTowardEarned || c.countsTowardInProgress;
const attemptKey = (c: AuditCourse): string => `${c.courseCode}|${c.term?.label ?? ''}`;

function programName(audit: ParsedDegreeAudit): string {
  return prettyTitle(audit.header.degree ?? audit.header.majors[0] ?? audit.header.programCode ?? 'Program');
}

function blockIndex(audit: ParsedDegreeAudit): Map<string, { block: RequirementBlock; label: string | null }> {
  const out = new Map<string, { block: RequirementBlock; label: string | null }>();
  for (const b of audit.requirements) {
    out.set(b.id, { block: b, label: null });
    for (const s of b.subRequirements) out.set(s.id, { block: b, label: s.label });
  }
  return out;
}

function refName(blockTitle: string, label: string | null): string {
  const title = prettyTitle(blockTitle);
  return label && norm(label) !== norm(blockTitle) ? `${title}: ${prettyTitle(label)}` : title;
}

function programRoles(course: AuditCourse, index: ReturnType<typeof blockIndex>): RequirementRef[] {
  const out: RequirementRef[] = [];
  for (const id of course.appliedTo) {
    const hit = index.get(id);
    if (!hit || !PROGRAM_CATEGORIES.has(hit.block.category)) continue;
    if (!out.some((r) => r.id === id)) out.push({ id, name: refName(hit.block.title, hit.label), category: hit.block.category });
  }
  return out;
}

/** SH an open item still needs. In-progress parts with nothing more listed need nothing new. */
function itemSh(item: Pick<OpenItem, 'category' | 'status' | 'needs'>): number {
  if (item.category === 'COOP') return 0; // co-op courses carry 0 SH
  const needs: NeedsSummary | null = item.needs;
  if (needs?.hours !== null && needs?.hours !== undefined) return needs.hours;
  if (needs?.courses !== null && needs?.courses !== undefined) return needs.courses * CREDIT_RULES.standardCourseSh;
  return item.status === 'IN_PROGRESS' ? 0 : CREDIT_RULES.standardCourseSh;
}

function programOpenItems(audit: ParsedDegreeAudit): OpenItem[] {
  return collectOpenItems(audit.requirements).filter((i) => PROGRAM_CATEGORIES.has(i.category));
}

/** Open program SH, counting OR'd alternatives once (the cheaper one). */
function openProgramSh(items: readonly OpenItem[]): number {
  let total = 0;
  let previous: { blockId: string; sh: number } | null = null;
  for (const item of items) {
    const sh = itemSh(item);
    if (item.alternativeToPrevious && previous && previous.blockId === item.blockId) {
      total -= previous.sh;
      total += Math.min(previous.sh, sh);
      previous = { blockId: item.blockId, sh: Math.min(previous.sh, sh) };
      continue;
    }
    total += sh;
    previous = { blockId: item.blockId, sh };
  }
  return round2(total);
}

function side(audit: ParsedDegreeAudit): ProgramSide {
  const openSh = openProgramSh(programOpenItems(audit));
  const remaining = audit.credits.remainingAfterInProgress;
  return {
    program: programName(audit),
    programCode: audit.header.programCode,
    college: audit.header.college ? prettyTitle(audit.header.college) : null,
    catalogYear: audit.header.catalogYear,
    concentrations: audit.header.concentrations.map(prettyTitle),
    minors: audit.header.minors.map(prettyTitle),
    isSample: audit.header.isSample,
    confidence: audit.parseReport.confidence,
    credits: { required: audit.credits.required, earned: audit.credits.earned, inProgress: audit.credits.inProgress, remaining },
    openRequirementSh: openSh,
    estimatedShToFinish: round2(Math.max(remaining, openSh)),
    openNupath: audit.nupath.filter((n) => n.status === 'REMAINING').map((n) => n.code),
    fromCatalog: (() => {
      const src = catalogSourceOf(audit);
      return src ? { url: src.url, edition: src.edition } : null;
    })(),
  };
}

function toOpenRequirement(item: OpenItem, alsoOpenNow: boolean): OpenRequirement {
  return {
    id: item.id,
    name: refName(item.blockTitle, item.label === item.blockTitle ? null : item.label),
    category: item.category,
    needs: item.needs?.text ?? null,
    inProgress: item.status === 'IN_PROGRESS' && itemSh(item) === 0,
    estimatedSh: itemSh(item),
    options: item.selectFrom.map(describePattern),
    alsoOpenNow,
  };
}

/** Requirement identity across two programs: the part's own label, so "Statistics" matches "Statistics". */
const requirementKey = (item: OpenItem): string => norm(item.label);

/* ------------------------------------------------------------------------------------------------
 * The comparison
 * ---------------------------------------------------------------------------------------------- */

export function comparePrograms(current: ParsedDegreeAudit, whatIf: ParsedDegreeAudit): ProgramComparison {
  const warnings: string[] = [];
  const currentSide = side(current);
  const whatIfSide = side(whatIf);
  const sameProgram =
    (current.header.programCode !== null && current.header.programCode === whatIf.header.programCode) ||
    (current.header.programCode === null && norm(currentSide.program) === norm(whatIfSide.program));

  // ---- match course attempts across the two audits ----
  const currentIndex = blockIndex(current);
  const whatIfIndex = blockIndex(whatIf);
  const currentCounting = current.courses.filter(counts);
  const whatIfCounting = whatIf.courses.filter(counts);
  const currentByKey = new Map<string, AuditCourse>();
  for (const c of currentCounting) if (!currentByKey.has(attemptKey(c))) currentByKey.set(attemptKey(c), c);

  const stillCount: CourseMove[] = [];
  const becomeElectives: CourseMove[] = [];
  const notApplied: CourseMove[] = [];
  let matched = 0;
  for (const w of whatIfCounting) {
    const c = currentByKey.get(attemptKey(w)) ?? null;
    if (c) matched += 1;
    const whatIfRoles = programRoles(w, whatIfIndex);
    const currentRoles = c ? programRoles(c, currentIndex) : [];
    const electiveOnly = w.appliedTo.some((id) => whatIfIndex.get(id)?.block.category === 'ELECTIVES');
    const fate: CourseFate = whatIfRoles.length > 0 ? 'STILL_COUNTS' : electiveOnly || w.nupath.length > 0 ? 'BECOMES_ELECTIVE' : 'NOT_APPLIED';
    const move: CourseMove = {
      course: w.courseCode,
      title: w.title ? prettyTitle(w.title) : null,
      term: w.term?.label ?? null,
      credits: w.credits,
      grade: w.grade,
      inProgress: w.countsTowardInProgress,
      currentRoles,
      whatIfRoles,
      nupath: [...w.nupath],
      fate,
      losesProgramCredit: fate !== 'STILL_COUNTS' && currentRoles.length > 0,
    };
    (fate === 'STILL_COUNTS' ? stillCount : fate === 'BECOMES_ELECTIVE' ? becomeElectives : notApplied).push(move);
  }
  // Courses that lost program credit first, then by term.
  becomeElectives.sort((a, b) => Number(b.losesProgramCredit) - Number(a.losesProgramCredit));

  const denominator = Math.max(currentCounting.length, whatIfCounting.length, 1);
  const recordMatch = { matched, current: currentCounting.length, whatIf: whatIfCounting.length, ratio: round2(matched / denominator) };
  const fromCatalog = catalogSourceOf(whatIf);
  if (fromCatalog) {
    warnings.push(
      `Estimated from Northeastern's ${fromCatalog.edition ? `${fromCatalog.edition} ` : ''}online catalog, not from a what-if audit: your courses are matched to ${whatIfSide.program}'s listed requirements by course number. ` +
        'Rules the catalog states in words (level limits, minimum grades, "choose from one group") are not applied, and no concentration is picked. A what-if audit from Student Hub gives the exact answer.',
    );
  } else if (recordMatch.ratio < 0.9) {
    warnings.push(
      `Only ${matched} of ${denominator} course attempts appear on both audits. A what-if audit should list the same courses as your current audit; run both from your own Student Hub on the same day.`,
    );
  }
  if (sameProgram) warnings.push('Both audits are for the same program, so this compares the program with itself.');
  for (const [label, s] of [['current', currentSide], ['what-if', whatIfSide]] as const) {
    if (s.confidence !== 'HIGH') warnings.push(`The ${label} audit was read with ${s.confidence.toLowerCase()} confidence; check its figures against the PDF.`);
  }
  if (!fromCatalog && current.header.catalogYear && whatIf.header.catalogYear && current.header.catalogYear !== whatIf.header.catalogYear) {
    warnings.push(`The what-if audit uses catalog year ${whatIf.header.catalogYear}; your current audit uses ${current.header.catalogYear}. Ask the new major's advisor which year you'd follow.`);
  }

  // ---- requirements: what's left, and what you'd leave behind ----
  const currentOpen = programOpenItems(current);
  const whatIfOpen = programOpenItems(whatIf);
  const currentKeys = new Set(currentOpen.map(requirementKey));
  const whatIfKeys = new Set(whatIfOpen.map(requirementKey));
  const newProgramOpen = whatIfOpen.map((i) => toOpenRequirement(i, currentKeys.has(requirementKey(i))));
  const leftBehind = currentOpen.filter((i) => !whatIfKeys.has(requirementKey(i))).map((i) => toOpenRequirement(i, true));

  // ---- time to finish ----
  const extraSh = round2(whatIfSide.estimatedShToFinish - currentSide.estimatedShToFinish);
  const load = CREDIT_RULES.standardLoadSh;
  const extraSemesters = extraSh > 0 ? Math.ceil(extraSh / load) : 0;
  const extraCourses = extraSh > 0 ? Math.ceil(extraSh / CREDIT_RULES.standardCourseSh) : 0;
  const direction = extraSh > 0 ? 'LONGER' : extraSh < 0 ? 'SHORTER' : 'SAME';
  const basis = (s: ProgramSide) =>
    s.openRequirementSh > s.credits.remaining
      ? `its open requirements need about ${s.openRequirementSh} SH, more than the ${s.credits.remaining} SH left on the total`
      : `the ${s.credits.remaining} SH left on the total covers its open requirements (about ${s.openRequirementSh} SH)`;
  const explanation =
    `${currentSide.program}: ${basis(currentSide)}. ${whatIfSide.program}: ${basis(whatIfSide)}. ` +
    'Estimate only: it assumes your in-progress courses finish, counts 4 SH for each course a requirement still needs, ' +
    "and assumes open NUpath requirements are covered by courses you take anyway. The new major's advisor confirms the real plan.";

  return {
    current: currentSide,
    whatIf: whatIfSide,
    sameProgram,
    recordMatch,
    courses: { stillCount, becomeElectives, notApplied },
    totals: {
      shStillCounting: round2(stillCount.reduce((t, m) => t + m.credits, 0)),
      shLosingProgramCredit: round2(becomeElectives.concat(notApplied).filter((m) => m.losesProgramCredit).reduce((t, m) => t + m.credits, 0)),
    },
    newProgramOpen,
    leftBehind,
    impact: { extraSh, extraCourses, extraSemesters, direction, explanation },
    warnings,
  };
}

/** Below this share of matching course attempts the two files are treated as different students. */
export const MIN_RECORD_MATCH = 0.5;

/* ------------------------------------------------------------------------------------------------
 * The compact view the chat model sees
 * ---------------------------------------------------------------------------------------------- */

const courseLine = (m: CourseMove): string =>
  `${m.course}${m.title ? ` ${m.title}` : ''} (${m.credits} SH${m.inProgress ? ', in progress' : ''})`;

export function comparisonToolView(c: ProgramComparison, limit = 14): Record<string, unknown> {
  const list = <T,>(items: T[], fn: (x: T) => unknown) => ({ total: items.length, items: items.slice(0, limit).map(fn), ...(items.length > limit ? { more: items.length - limit } : {}) });
  const sideView = (s: ProgramSide) => ({
    program: s.program,
    ...(s.fromCatalog ? { source: `Estimated from the online catalog (${s.fromCatalog.url}), not a what-if audit` } : {}),
    program_code: s.programCode,
    college: s.college,
    catalog_year: s.catalogYear,
    concentrations: s.concentrations,
    credits: { required: s.credits.required, earned: s.credits.earned, in_progress: s.credits.inProgress, remaining_on_total: s.credits.remaining },
    open_program_requirement_sh: s.openRequirementSh,
    estimated_sh_to_finish: s.estimatedShToFinish,
    open_nupath: s.openNupath,
  });
  return {
    current_program: sideView(c.current),
    what_if_program: sideView(c.whatIf),
    same_program: c.sameProgram,
    impact: {
      extra_sh: c.impact.extraSh,
      extra_courses: c.impact.extraCourses,
      extra_full_time_semesters: c.impact.extraSemesters,
      direction: c.impact.direction,
      explanation: c.impact.explanation,
    },
    sh_still_counting: c.totals.shStillCounting,
    sh_losing_program_credit: c.totals.shLosingProgramCredit,
    courses_that_still_count: list(c.courses.stillCount, (m) => ({ course: courseLine(m), fills: m.whatIfRoles.map((r) => r.name) })),
    // Split the same way the Change of major tab does, so the chat and the page give the same counts.
    courses_that_lose_major_credit: list(c.courses.becomeElectives.filter((m) => m.losesProgramCredit), (m) => ({
      course: courseLine(m),
      counted_for_now: m.currentRoles.map((r) => r.name),
      ...(m.nupath.length ? { still_covers_nupath: m.nupath } : {}),
    })),
    courses_already_general_electives_or_nupath_only: list([...c.courses.becomeElectives.filter((m) => !m.losesProgramCredit), ...c.courses.notApplied], (m) => courseLine(m)),
    still_needed_in_new_program: list(c.newProgramOpen, (r) => ({
      requirement: r.name,
      needs: r.needs,
      estimated_sh: r.estimatedSh,
      options: r.options.slice(0, 8),
      ...(r.options.length > 8 ? { more_options: r.options.length - 8 } : {}),
      ...(r.alsoOpenNow ? { also_open_on_current_audit: true } : {}),
    })),
    current_requirements_left_behind: list(c.leftBehind, (r) => ({ requirement: r.name, current_audit_id: r.id, needs: r.needs })),
    warnings: c.warnings,
    how_to_cite:
      'Cite current-audit sections as [§ID] using current_audit_id values or the current audit. What-if requirements have no citation IDs: name them in words (for example "the what-if audit\'s Statistics requirement").',
    next_step:
      "A change of major needs approval: the student discusses it with an advisor in the major they'd move into, who certifies the change-of-major criteria or sets up a transition term. Point them there; lookup_nu_policy('change major') has the catalog rules.",
  };
}
