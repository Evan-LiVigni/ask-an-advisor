/**
 * Degree audit ↔ course catalog comparison.
 *
 * Takes the ParsedDegreeAudit that `parser/` builds from a myPAWS PDF and the course catalog
 * (bundled data plus anything scraped into catalog-data/ with `npm run import:catalog`) and works out:
 *
 *   - every open requirement, with its SELECT FROM list expanded against the catalog, including
 *     wildcards (FINA 4XXX), ranges (ARTH 1000–2999), whole subjects and NUpath attributes
 *   - mustTake:               courses that are the only way left to finish an open requirement
 *   - canTakeNow:             courses that count toward an open requirement and whose prerequisites are met
 *   - canTakeAfterInProgress: met once the courses the student is taking now finish
 *   - notYetEligible:         prerequisites missing, with what is missing and which option unlocks it
 *   - needsManualCheck:       prerequisites with non-course conditions, or no prerequisite data loaded
 *   - auditCatalogDifferences: completed courses whose credits or NUpath differ from the catalog,
 *                              or that the current catalog no longer lists
 *   - coverageGaps:           subjects the open requirements need that haven't been scraped yet
 *
 * The audit decides what the student needs (it follows their catalog year). The catalog decides
 * what a course is (title, hours, prerequisites, NUpath). Nothing here guesses: when the catalog
 * can't answer, the course is marked for a manual check.
 *
 * Pure function over its inputs: no file system, no network, no AI model.
 */
import type { AuditCourse, CoursePattern, NUpathCode, ParsedDegreeAudit, RequirementCategory } from '@/shared/types/audit';
import { describePattern, patternMatches } from '@/shared/academic/patterns';
import { parseTerm } from '@/shared/academic/terms';
import type { CatalogCourse, CourseCatalog } from '@/shared/catalog/catalog';
import { evaluatePrereqs, statusFromScore, type PrereqNode, type PrereqRecord } from '@/shared/catalog/prereq-expr';
import { formatSh, prettyTitle } from '@/shared/format';
import { evaluateCoursePrerequisites } from '@/features/degree-audit/tools/prerequisites';
import { auditPrereqRecords, collectOpenItems, type OpenItem } from '@/features/degree-audit/tools/records';

/* ------------------------------------------------------------------------------------------------
 * Result shapes
 * ---------------------------------------------------------------------------------------------- */

export type OptionEligibility =
  | 'ELIGIBLE_NOW'
  | 'ELIGIBLE_AFTER_IN_PROGRESS'
  | 'NOT_YET'
  | 'CHECK_MANUALLY'
  | 'NO_PREREQ_DATA';

export interface RequirementRef {
  id: string;
  requirement: string;
}

/** One course the student hasn't taken that counts toward at least one open requirement. */
export interface CourseOption {
  course: string;
  title: string | null;
  /** Catalog hours as printed ("4", "1-4"); null when the course isn't in the loaded catalog. */
  hours: string | null;
  inCatalog: boolean;
  nupath: NUpathCode[];
  eligibility: OptionEligibility;
  /** "One of: CS 2000 | DS 2000" style lines, empty unless eligibility is NOT_YET. */
  missingPrerequisites: string[];
  /** Grade, concurrency and transfer caveats from the prerequisite check, and catalog caveats. */
  notes: string[];
  /** Open requirements this course could count toward. More than one means a possible double count. */
  countsToward: RequirementRef[];
  /** True when an open requirement can't be finished without this course. */
  mustTake: boolean;
  /** Other options whose prerequisites this course alone would complete. */
  unlocks: string[];
  /** For NOT_YET options: the options that would each complete its prerequisites. */
  unlockedBy: string[];
  /** Earlier attempts on the audit that didn't earn credit ("Spring 2025: F"). */
  priorAttempts: string[];
}

export type CoursesNeededBasis = 'AUDIT_COURSE_COUNT' | 'ESTIMATED_FROM_HOURS' | 'UNKNOWN';

export interface RequirementComparison {
  id: string;
  blockId: string;
  requirement: string;
  item: string;
  category: RequirementCategory;
  status: string;
  needs: string | null;
  coursesNeeded: number | null;
  coursesNeededBasis: CoursesNeededBasis;
  /** Courses the audit already applied here (completed or in progress). */
  appliedCourses: string[];
  /** DARS OR'd this item with a neighbour, so finishing the other one also closes it. */
  hasAlternatives: boolean;
  /** Untaken course codes that fit the SELECT FROM list, best eligibility first. */
  options: string[];
  optionCounts: { total: number; eligibleNow: number; afterInProgress: number; notYet: number; unknown: number };
  /** Courses the student already took that fit this list but the audit applied somewhere else. */
  takenButAppliedElsewhere: string[];
  /** Parts of the SELECT FROM list the catalog couldn't expand (free text, subjects not scraped). */
  unexpandedPatterns: string[];
  /** False when the catalog data can't list every course that would count (so mustTake isn't claimed). */
  optionsComplete: boolean;
  mustTake: string[];
  /** Fewer known options than courses needed: the catalog data is probably incomplete. */
  shortOfOptions: boolean;
  notes: string[];
  cite: string;
}

export type AuditCatalogDifferenceKind = 'NOT_IN_CATALOG' | 'CREDIT_MISMATCH' | 'NUPATH_NOT_IN_CATALOG';

export interface AuditCatalogDifference {
  course: string;
  term: string | null;
  kind: AuditCatalogDifferenceKind;
  detail: string;
}

export interface CatalogComparison {
  catalog: { edition: string; sources: string[]; courses: number; subjectsWithFullData: string[] };
  audit: {
    program: string | null;
    catalogYear: string | null;
    isSample: boolean;
    confidence: ParsedDegreeAudit['parseReport']['confidence'];
    requiredSh: number;
    earnedSh: number;
    inProgressSh: number;
    remainingSh: number;
  };
  planningTerm: string | null;
  summary: {
    openRequirements: number;
    completingWithInProgress: number;
    mustTake: number;
    canTakeNow: number;
    canTakeAfterInProgress: number;
    notYetEligible: number;
    needsManualCheck: number;
    doubleCountCandidates: number;
    auditCatalogDifferences: number;
  };
  warnings: string[];
  requirements: RequirementComparison[];
  /** Requirements DARS marks IP: they finish when the courses already applied finish, so they need nothing new. */
  completingWithInProgress: Array<{ id: string; requirement: string; appliedCourses: string[]; cite: string }>;
  mustTake: CourseOption[];
  canTakeNow: CourseOption[];
  canTakeAfterInProgress: CourseOption[];
  notYetEligible: CourseOption[];
  needsManualCheck: CourseOption[];
  /** Options that count toward two or more open requirements. DARS and block notes cap double counting. */
  doubleCountCandidates: CourseOption[];
  auditCatalogDifferences: AuditCatalogDifference[];
  coverageGaps: { subjects: string[]; importCommand: string | null; optionsNotInCatalog: string[] };
}

export interface CompareOptions {
  /** Term the student is planning, e.g. "Fall 2027". In-progress courses count as finished before it. */
  planningTerm?: string | null;
  /**
   * Courses the student has planned for earlier terms (the Husky Plan). They count as planned for
   * prerequisites and are not offered again as options.
   */
  plannedRecords?: PrereqRecord[];
}

/* ------------------------------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------------------------- */

/** Requirement categories that are about totals or GPA, not courses. */
const NON_COURSE_CATEGORIES: ReadonlySet<RequirementCategory> = new Set(['TOTAL_HOURS', 'GPA', 'INFORMATIONAL']);

const ELIGIBILITY_RANK: Record<OptionEligibility, number> = {
  ELIGIBLE_NOW: 0,
  ELIGIBLE_AFTER_IN_PROGRESS: 1,
  CHECK_MANUALLY: 2,
  NO_PREREQ_DATA: 3,
  NOT_YET: 4,
};

/** Hours a course is assumed to carry when the audit gives only hours (Northeastern's standard course). */
const STANDARD_COURSE_SH = 4;

const subjectOf = (code: string): string => code.split(' ')[0];

/** Subjects whose course-description page has been loaded in full (not just a few NUpath attributes). */
function subjectsWithFullData(catalog: CourseCatalog): Set<string> {
  const out = new Set<string>();
  for (const code of catalog.codes()) {
    if (catalog.get(code)?.prerequisitesKnown) out.add(subjectOf(code));
  }
  return out;
}

function eligibilityOf(code: string, records: readonly PrereqRecord[], target: number | null, catalog: CourseCatalog): { eligibility: OptionEligibility; missing: string[]; notes: string[] } {
  const { snapshot } = evaluateCoursePrerequisites(code, records, target, catalog);
  switch (snapshot.status) {
    case 'NO_DATA':
      return { eligibility: 'NO_PREREQ_DATA', missing: [], notes: [] };
    case 'NONE_LISTED':
    case 'SATISFIED':
      return { eligibility: 'ELIGIBLE_NOW', missing: [], notes: snapshot.notes };
    case 'SATISFIED_PENDING_IN_PROGRESS':
      return { eligibility: 'ELIGIBLE_AFTER_IN_PROGRESS', missing: [], notes: snapshot.notes };
    case 'SATISFIED_IF_PLANNED':
      return { eligibility: 'ELIGIBLE_AFTER_IN_PROGRESS', missing: [], notes: [...snapshot.notes, 'Met once the courses planned for earlier terms are finished.'] };
    case 'NEEDS_MANUAL_CHECK':
      return { eligibility: 'CHECK_MANUALLY', missing: snapshot.missing, notes: snapshot.notes };
    default:
      return { eligibility: 'NOT_YET', missing: snapshot.missing, notes: snapshot.notes };
  }
}

/** Every course code named anywhere in a prerequisite tree. */
function prereqLeafCodes(node: PrereqNode | null, out = new Set<string>()): Set<string> {
  if (!node) return out;
  if (node.kind === 'course') out.add(node.code);
  else if (node.kind === 'all' || node.kind === 'any') for (const item of node.items) prereqLeafCodes(item, out);
  return out;
}

/**
 * Catalog courses that fit one SELECT FROM pattern. `complete` is false when the catalog can't
 * be trusted to list every match (subject not scraped, NUpath attribute, free text).
 */
function expandPattern(p: CoursePattern, catalog: CourseCatalog, fullSubjects: ReadonlySet<string>): { codes: string[]; complete: boolean } {
  switch (p.kind) {
    case 'EXACT': {
      const code = `${p.subject} ${p.number}`;
      return { codes: [code], complete: true };
    }
    case 'WILDCARD':
    case 'RANGE':
    case 'SUBJECT': {
      const codes = catalog.codes().filter((code) => patternMatches(p, code) === true);
      return { codes, complete: p.subject !== undefined && fullSubjects.has(p.subject) };
    }
    case 'ATTRIBUTE':
      // Only scraped subjects carry attributes, so an attribute list is never complete.
      return { codes: p.attribute ? catalog.withAttribute(p.attribute).map((c) => c.code) : [], complete: false };
    default:
      return { codes: [], complete: false };
  }
}

/** Which open items have an OR'd neighbour (DARS "OR" between sub-requirements or blocks). */
function itemsWithAlternatives(audit: ParsedDegreeAudit): Set<string> {
  const out = new Set<string>();
  const mark = <T extends { id: string; alternativeToPrevious: boolean }>(list: readonly T[]) => {
    list.forEach((entry, i) => {
      const next = list[i + 1];
      if (entry.alternativeToPrevious || next?.alternativeToPrevious) out.add(entry.id);
    });
  };
  mark(audit.requirements);
  for (const block of audit.requirements) mark(block.subRequirements);
  return out;
}

function coursesNeededFor(item: OpenItem): { count: number | null; basis: CoursesNeededBasis } {
  if (item.needs?.courses != null) return { count: item.needs.courses, basis: 'AUDIT_COURSE_COUNT' };
  if (item.needs?.hours != null && item.needs.hours > 0) return { count: Math.ceil(item.needs.hours / STANDARD_COURSE_SH), basis: 'ESTIMATED_FROM_HOURS' };
  return { count: null, basis: 'UNKNOWN' };
}

function termLabel(course: AuditCourse): string {
  return course.term?.label ?? (course.isTransfer ? 'Transfer' : 'Unknown term');
}

function byOptionRank(options: ReadonlyMap<string, CourseOption>) {
  return (a: string, b: string): number => {
    const oa = options.get(a);
    const ob = options.get(b);
    if (!oa || !ob) return a.localeCompare(b);
    return (
      Number(ob.mustTake) - Number(oa.mustTake) ||
      ELIGIBILITY_RANK[oa.eligibility] - ELIGIBILITY_RANK[ob.eligibility] ||
      ob.countsToward.length - oa.countsToward.length ||
      ob.unlocks.length - oa.unlocks.length ||
      a.localeCompare(b)
    );
  };
}

/* ------------------------------------------------------------------------------------------------
 * Audit ↔ catalog differences for courses already taken
 * ---------------------------------------------------------------------------------------------- */

function auditCatalogDifferences(audit: ParsedDegreeAudit, catalog: CourseCatalog, fullSubjects: ReadonlySet<string>): AuditCatalogDifference[] {
  const out: AuditCatalogDifference[] = [];
  const seen = new Set<string>();
  for (const c of audit.courses) {
    if (!c.countsTowardEarned && !c.countsTowardInProgress) continue;
    const entry: CatalogCourse | undefined = catalog.get(c.courseCode);
    const term = c.term?.label ?? null;
    if (!entry) {
      // Only meaningful when the subject was scraped in full; otherwise it's a coverage gap, not a difference.
      if (!c.isTransfer && fullSubjects.has(c.subject) && !seen.has(`${c.courseCode}|missing`)) {
        seen.add(`${c.courseCode}|missing`);
        out.push({
          course: c.courseCode,
          term,
          kind: 'NOT_IN_CATALOG',
          detail: `${c.courseCode} is on the audit but not in the ${catalog.edition} catalog data for ${c.subject}. It may have been renumbered or retired; the audit is still the record of what counted.`,
        });
      }
      continue;
    }
    if (!c.isTransfer && c.credits > 0 && entry.hoursMin !== null && entry.hoursMax !== null && (c.credits < entry.hoursMin - 1e-9 || c.credits > entry.hoursMax + 1e-9)) {
      out.push({
        course: c.courseCode,
        term,
        kind: 'CREDIT_MISMATCH',
        detail: `The audit shows ${formatSh(c.credits)} SH; the catalog lists ${entry.hoursText} SH.`,
      });
    }
    const missingAttrs = c.nupath.filter((code) => !entry.nupath.includes(code));
    if (missingAttrs.length && (entry.prerequisitesKnown || entry.nupath.length)) {
      out.push({
        course: c.courseCode,
        term,
        kind: 'NUPATH_NOT_IN_CATALOG',
        detail: `The audit applies NUpath ${missingAttrs.join(', ')}; the ${catalog.edition} catalog lists ${entry.nupath.length ? entry.nupath.join(', ') : 'no NUpath attributes'}. Attributes are set per term, so the audit still counts for past terms; check before retaking or recommending it.`,
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Main entry point
 * ---------------------------------------------------------------------------------------------- */

export function compareAuditToCatalog(audit: ParsedDegreeAudit, catalog: CourseCatalog, options: CompareOptions = {}): CatalogComparison {
  const fullSubjects = subjectsWithFullData(catalog);
  const planned = options.planningTerm ? parseTerm(options.planningTerm) : null;
  const target = planned && planned.year !== null ? planned.sortKey : null;
  const fromPlan = options.plannedRecords ?? [];
  const records = [...auditPrereqRecords(audit), ...fromPlan];
  const warnings: string[] = [];

  const taken = new Set([...audit.courses.filter((c) => c.countsTowardEarned || c.countsTowardInProgress).map((c) => c.courseCode), ...fromPlan.map((r) => r.code)]);
  const priorAttempts = new Map<string, string[]>();
  for (const c of audit.courses) {
    if (taken.has(c.courseCode) || !['FAILED', 'WITHDRAWN', 'INCOMPLETE', 'NOT_ENROLLED'].includes(c.status)) continue;
    const list = priorAttempts.get(c.courseCode) ?? [];
    list.push(`${termLabel(c)}: ${c.grade ?? c.status.toLowerCase()}`);
    priorAttempts.set(c.courseCode, list);
  }
  const courseByKey = new Map(audit.courses.map((c) => [c.key, c]));
  const alternatives = itemsWithAlternatives(audit);

  const courseItems = collectOpenItems(audit.requirements).filter((i) => !NON_COURSE_CATEGORIES.has(i.category));
  const isInProgress = (i: OpenItem) => i.status === 'IN_PROGRESS' || i.status === 'IP';
  const openItems = courseItems.filter((i) => !isInProgress(i));
  const appliedCodes = (i: OpenItem) => i.courseKeys.map((k) => courseByKey.get(k)?.courseCode).filter((c): c is string => Boolean(c));
  const completingWithInProgress = courseItems.filter(isInProgress).map((i) => ({
    id: i.id,
    requirement: `${prettyTitle(i.blockTitle)} › ${prettyTitle(i.label)}`,
    appliedCourses: appliedCodes(i),
    cite: `[§${i.id}]`,
  }));
  const optionMap = new Map<string, CourseOption>();
  const gapSubjects = new Set<string>();

  type Draft = { item: OpenItem; options: string[]; takenElsewhere: string[]; unexpanded: string[]; complete: boolean };
  const drafts: Draft[] = [];

  for (const item of openItems) {
    const candidates = new Set<string>();
    const unexpanded: string[] = [];
    let complete = item.selectFrom.length > 0;
    for (const p of item.selectFrom) {
      const { codes, complete: patternComplete } = expandPattern(p, catalog, fullSubjects);
      for (const code of codes) candidates.add(code);
      if (!patternComplete) {
        complete = false;
        if (p.kind !== 'EXACT' && p.kind !== 'ATTRIBUTE') unexpanded.push(describePattern(p));
      }
      // EXACT courses are checked one by one below; a wildcard/range/subject list needs its whole subject.
      if (p.kind !== 'EXACT' && p.subject && !fullSubjects.has(p.subject)) gapSubjects.add(p.subject);
    }

    const applied = new Set(appliedCodes(item));
    const opts: string[] = [];
    const takenElsewhere: string[] = [];
    for (const code of [...candidates].sort()) {
      const entry = catalog.get(code);
      if (item.notFrom.some((n) => patternMatches(n, code, entry?.nupath) === true)) continue;
      if (taken.has(code)) {
        if (!applied.has(code)) takenElsewhere.push(code);
        continue;
      }
      opts.push(code);
      let option = optionMap.get(code);
      if (!option) {
        const e = eligibilityOf(code, records, target, catalog);
        const notes = [...e.notes];
        if (!entry && fullSubjects.has(subjectOf(code))) {
          notes.push(`Not in the ${catalog.edition} catalog even though ${subjectOf(code)} is loaded: it may be retired, renumbered or not offered; check Banner.`);
        }
        option = {
          course: code,
          title: entry?.title || null,
          hours: entry?.hoursText ?? null,
          inCatalog: Boolean(entry),
          nupath: entry?.nupath ?? [],
          eligibility: e.eligibility,
          missingPrerequisites: e.missing,
          notes,
          countsToward: [],
          mustTake: false,
          unlocks: [],
          unlockedBy: [],
          priorAttempts: priorAttempts.get(code) ?? [],
        };
        optionMap.set(code, option);
      }
      option.countsToward.push({ id: item.id, requirement: `${prettyTitle(item.blockTitle)} › ${prettyTitle(item.label)}` });
    }
    drafts.push({ item, options: opts, takenElsewhere, unexpanded, complete });
  }

  // What each option unlocks: completing option A alone satisfies option B's prerequisites.
  const notYet = [...optionMap.values()].filter((o) => o.eligibility === 'NOT_YET');
  for (const blocked of notYet) {
    const tree = catalog.get(blocked.course)?.prereqTree ?? null;
    for (const code of prereqLeafCodes(tree)) {
      const unlocker = optionMap.get(code);
      if (!unlocker || unlocker === blocked || !tree) continue;
      const hypothetical: PrereqRecord = { code, grade: null, status: 'planned', termLabel: null, sortKey: null, source: 'plan' };
      const score = evaluatePrereqs(tree, [...records, hypothetical], null).score;
      if (statusFromScore(score) !== 'NOT_SATISFIED') {
        unlocker.unlocks.push(blocked.course);
        blocked.unlockedBy.push(code);
      }
    }
  }

  // Must-take: an open item whose known options are no more than the courses it still needs.
  const requirements: RequirementComparison[] = drafts.map(({ item, options: opts, takenElsewhere, unexpanded, complete }) => {
    const needed = coursesNeededFor(item);
    const hasAlternatives = alternatives.has(item.id);
    const slots = Math.max(1, needed.count ?? 1);
    const forced = complete && !hasAlternatives && opts.length > 0 && opts.length <= slots;
    if (forced) for (const code of opts) optionMap.get(code)!.mustTake = true;
    const counts = { total: opts.length, eligibleNow: 0, afterInProgress: 0, notYet: 0, unknown: 0 };
    for (const code of opts) {
      const e = optionMap.get(code)!.eligibility;
      if (e === 'ELIGIBLE_NOW') counts.eligibleNow += 1;
      else if (e === 'ELIGIBLE_AFTER_IN_PROGRESS') counts.afterInProgress += 1;
      else if (e === 'NOT_YET') counts.notYet += 1;
      else counts.unknown += 1;
    }
    return {
      id: item.id,
      blockId: item.blockId,
      requirement: prettyTitle(item.blockTitle),
      item: prettyTitle(item.label),
      category: item.category,
      status: item.status,
      needs: item.needs?.text ?? null,
      coursesNeeded: needed.count,
      coursesNeededBasis: needed.basis,
      appliedCourses: appliedCodes(item),
      hasAlternatives,
      options: opts,
      optionCounts: counts,
      takenButAppliedElsewhere: takenElsewhere,
      unexpandedPatterns: unexpanded,
      optionsComplete: complete,
      mustTake: forced ? [...opts] : [],
      shortOfOptions: needed.count !== null && opts.length < needed.count,
      notes: item.notes,
      cite: `[§${item.id}]`,
    };
  });

  const rank = byOptionRank(optionMap);
  for (const r of requirements) r.options.sort(rank);
  for (const o of optionMap.values()) {
    o.unlocks.sort();
    o.unlockedBy.sort(rank);
  }
  const all = [...optionMap.keys()].sort(rank).map((code) => optionMap.get(code)!);
  const bucket = (...kinds: OptionEligibility[]) => all.filter((o) => kinds.includes(o.eligibility));

  for (const o of all) if (o.eligibility === 'NO_PREREQ_DATA') gapSubjects.add(subjectOf(o.course));
  const subjects = [...gapSubjects].filter((s) => !fullSubjects.has(s)).sort();

  // Warnings the student (or the model) should see before trusting the lists.
  const auditYear = /\d{4}/.exec(audit.header.catalogYear ?? '')?.[0] ?? null;
  const catalogYear = /\d{4}/.exec(catalog.edition)?.[0] ?? null;
  if (auditYear && catalogYear && auditYear !== catalogYear) {
    warnings.push(
      `The audit follows the ${audit.header.catalogYear} catalog year; course data is from the ${catalog.edition} catalog. Requirement lists come from the audit (correct for this student); titles, hours, prerequisites and NUpath attributes are current-catalog values.`,
    );
  }
  if (audit.parseReport.confidence !== 'HIGH') warnings.push(`The audit was read with ${audit.parseReport.confidence.toLowerCase()} confidence; check the requirement list against myPAWS.`);
  if (subjects.length) warnings.push(`No course-description data is loaded for ${subjects.join(', ')}, so options in those subjects show NO_PREREQ_DATA and wildcard lists may be incomplete.`);
  if (requirements.some((r) => r.shortOfOptions)) warnings.push('Some requirements need more courses than the loaded catalog data lists; scrape the missing subjects or check Banner.');
  if (audit.header.isSample) warnings.push('This is the synthetic sample audit.');

  const differences = auditCatalogDifferences(audit, catalog, fullSubjects);
  const mustTake = all.filter((o) => o.mustTake);
  const canTakeNow = bucket('ELIGIBLE_NOW');
  const canTakeAfterInProgress = bucket('ELIGIBLE_AFTER_IN_PROGRESS');
  const notYetEligible = bucket('NOT_YET');
  const needsManualCheck = bucket('CHECK_MANUALLY', 'NO_PREREQ_DATA');
  const doubleCountCandidates = all.filter((o) => o.countsToward.length > 1);

  return {
    catalog: { edition: catalog.edition, sources: catalog.sources, courses: catalog.size, subjectsWithFullData: [...fullSubjects].sort() },
    audit: {
      program: audit.header.degree ?? audit.header.majors[0] ?? null,
      catalogYear: audit.header.catalogYear,
      isSample: audit.header.isSample,
      confidence: audit.parseReport.confidence,
      requiredSh: audit.credits.required,
      earnedSh: audit.credits.earned,
      inProgressSh: audit.credits.inProgress,
      remainingSh: audit.credits.remainingAfterInProgress,
    },
    planningTerm: planned?.label ?? null,
    summary: {
      openRequirements: requirements.length,
      completingWithInProgress: completingWithInProgress.length,
      mustTake: mustTake.length,
      canTakeNow: canTakeNow.length,
      canTakeAfterInProgress: canTakeAfterInProgress.length,
      notYetEligible: notYetEligible.length,
      needsManualCheck: needsManualCheck.length,
      doubleCountCandidates: doubleCountCandidates.length,
      auditCatalogDifferences: differences.length,
    },
    warnings,
    requirements,
    completingWithInProgress,
    mustTake,
    canTakeNow,
    canTakeAfterInProgress,
    notYetEligible,
    needsManualCheck,
    doubleCountCandidates,
    auditCatalogDifferences: differences,
    coverageGaps: {
      subjects,
      importCommand: subjects.length ? `npm run import:catalog -- ${subjects.join(' ')}` : null,
      optionsNotInCatalog: all.filter((o) => !o.inCatalog).map((o) => o.course),
    },
  };
}

/* ------------------------------------------------------------------------------------------------
 * Views: a compact one for the chat tool and a plain-text report for the command line
 * ---------------------------------------------------------------------------------------------- */

function compactOption(o: CourseOption): Record<string, unknown> {
  return {
    course: o.course,
    title: o.title,
    hours: o.hours,
    eligibility: o.eligibility,
    counts_toward: o.countsToward.map((r) => r.id),
    ...(o.mustTake ? { must_take: true } : {}),
    ...(o.nupath.length ? { nupath: o.nupath } : {}),
    ...(o.missingPrerequisites.length ? { missing: o.missingPrerequisites } : {}),
    ...(o.unlocks.length ? { unlocks: o.unlocks } : {}),
    ...(o.unlockedBy.length ? { unlocked_by: o.unlockedBy } : {}),
    ...(o.notes.length ? { notes: o.notes } : {}),
    ...(o.priorAttempts.length ? { prior_attempts: o.priorAttempts } : {}),
  };
}

/** The comparison trimmed for the model: every list capped at `limit` entries, with totals kept. */
export function comparisonToolView(c: CatalogComparison, limit = 15): Record<string, unknown> {
  const capped = (list: CourseOption[]) => ({ total: list.length, courses: list.slice(0, limit).map(compactOption) });
  return {
    catalog_edition: c.catalog.edition,
    audit_catalog_year: c.audit.catalogYear,
    planning_term: c.planningTerm,
    remaining_sh: c.audit.remainingSh,
    summary: c.summary,
    warnings: c.warnings,
    must_take: c.mustTake.map(compactOption),
    can_take_now: capped(c.canTakeNow),
    can_take_after_in_progress: capped(c.canTakeAfterInProgress),
    not_yet_eligible: capped(c.notYetEligible),
    needs_manual_check: capped(c.needsManualCheck),
    completing_with_in_progress: c.completingWithInProgress,
    double_count_candidates: c.doubleCountCandidates.slice(0, limit).map((o) => ({ course: o.course, counts_toward: o.countsToward.map((r) => r.id) })),
    requirements: c.requirements.map((r) => ({
      id: r.id,
      requirement: `${r.requirement} › ${r.item}`,
      needs: r.needs,
      applied: r.appliedCourses,
      options: r.options.slice(0, limit),
      option_counts: r.optionCounts,
      ...(r.mustTake.length ? { must_take: r.mustTake } : {}),
      ...(r.hasAlternatives ? { has_alternatives: true } : {}),
      ...(r.takenButAppliedElsewhere.length ? { taken_but_applied_elsewhere: r.takenButAppliedElsewhere } : {}),
      ...(r.unexpandedPatterns.length ? { unexpanded_patterns: r.unexpandedPatterns } : {}),
      options_complete: r.optionsComplete,
      cite: r.cite,
    })),
    audit_catalog_differences: c.auditCatalogDifferences,
    coverage_gaps: c.coverageGaps,
    note: 'Options come from the audit SELECT FROM lists expanded against the loaded catalog. DARS decides where a course finally applies, and block notes limit double counting. Banner enforces prerequisites and may add restrictions the catalog text does not show.',
  };
}

const ELIGIBILITY_TEXT: Record<OptionEligibility, string> = {
  ELIGIBLE_NOW: 'eligible now',
  ELIGIBLE_AFTER_IN_PROGRESS: 'eligible once current courses finish',
  NOT_YET: 'prerequisites missing',
  CHECK_MANUALLY: 'check prerequisites manually',
  NO_PREREQ_DATA: 'no prerequisite data loaded',
};

function optionLine(o: CourseOption): string {
  const parts = [`${o.course}${o.title ? ` ${o.title}` : ''}${o.hours ? ` (${o.hours} SH)` : ''}`, ELIGIBILITY_TEXT[o.eligibility], `counts toward ${o.countsToward.map((r) => r.id).join(', ')}`];
  if (o.missingPrerequisites.length) parts.push(`needs ${o.missingPrerequisites.join('; ')}`);
  if (o.unlockedBy.length) parts.push(`unlocked by ${o.unlockedBy.join(' or ')}`);
  if (o.unlocks.length) parts.push(`unlocks ${o.unlocks.join(', ')}`);
  if (o.priorAttempts.length) parts.push(`earlier attempt ${o.priorAttempts.join(', ')}`);
  return `  ${parts.join('  ·  ')}`;
}

/** Human-readable report, used by `npm run compare:audit`. */
export function formatComparisonReport(c: CatalogComparison, limit = 20): string {
  const out: string[] = [];
  const section = (title: string, list: CourseOption[]) => {
    out.push('', `${title} (${list.length})`);
    if (!list.length) out.push('  —');
    for (const o of list.slice(0, limit)) out.push(optionLine(o));
    if (list.length > limit) out.push(`  … ${list.length - limit} more (use --json for the full list)`);
  };

  out.push(`Audit vs. catalog: ${c.audit.program ? prettyTitle(c.audit.program) : 'program unknown'} (audit catalog year ${c.audit.catalogYear ?? '—'}; course data ${c.catalog.edition}, ${c.catalog.courses} courses)`);
  out.push(`${formatSh(c.audit.earnedSh)} SH earned + ${formatSh(c.audit.inProgressSh)} in progress of ${formatSh(c.audit.requiredSh)}; ${formatSh(c.audit.remainingSh)} SH to go${c.planningTerm ? `; planning ${c.planningTerm}` : ''}`);
  if (c.warnings.length) {
    out.push('', 'Warnings');
    for (const w of c.warnings) out.push(`  ! ${w}`);
  }

  out.push('', `Open requirements (${c.requirements.length})`);
  for (const r of c.requirements) {
    const head = `  ${r.id.padEnd(7)} ${r.requirement} › ${r.item}${r.needs ? `  [needs ${r.needs}]` : ''}`;
    out.push(head);
    if (r.appliedCourses.length) out.push(`          applied: ${r.appliedCourses.join(', ')}`);
    if (r.mustTake.length) out.push(`          MUST TAKE: ${r.mustTake.join(', ')}`);
    else if (r.options.length) {
      const k = r.optionCounts;
      out.push(`          ${k.total} option(s): ${k.eligibleNow} now, ${k.afterInProgress} after in-progress, ${k.notYet} blocked, ${k.unknown} unknown — ${r.options.slice(0, 8).join(', ')}${r.options.length > 8 ? ', …' : ''}`);
    } else out.push('          no options found in the loaded catalog');
    if (r.hasAlternatives) out.push('          OR’d with a neighbouring requirement on the audit');
    if (r.takenButAppliedElsewhere.length) out.push(`          already taken, applied elsewhere: ${r.takenButAppliedElsewhere.join(', ')}`);
    if (r.unexpandedPatterns.length) out.push(`          not expanded (subject not scraped or free text): ${r.unexpandedPatterns.join(', ')}`);
  }

  if (c.completingWithInProgress.length) {
    out.push('', `Finish once in-progress courses finish (${c.completingWithInProgress.length})`);
    for (const r of c.completingWithInProgress) out.push(`  ${r.id.padEnd(7)} ${r.requirement}${r.appliedCourses.length ? `  (${r.appliedCourses.join(', ')})` : ''}`);
  }

  section('Must take', c.mustTake);
  section('Can take now', c.canTakeNow);
  section('Can take once in-progress courses finish', c.canTakeAfterInProgress);
  section('Not yet eligible', c.notYetEligible);
  section('Check manually (no data or non-course prerequisites)', c.needsManualCheck);

  out.push('', `Could count toward more than one open requirement (${c.doubleCountCandidates.length})`);
  if (!c.doubleCountCandidates.length) out.push('  —');
  for (const o of c.doubleCountCandidates.slice(0, limit)) out.push(`  ${o.course}: ${o.countsToward.map((r) => r.id).join(' + ')}`);

  out.push('', `Audit vs. catalog differences (${c.auditCatalogDifferences.length})`);
  if (!c.auditCatalogDifferences.length) out.push('  —');
  for (const d of c.auditCatalogDifferences) out.push(`  ${d.course}${d.term ? ` (${d.term})` : ''} ${d.kind}: ${d.detail}`);

  if (c.coverageGaps.importCommand) out.push('', `Scrape the missing subjects with:  ${c.coverageGaps.importCommand}`);
  return out.join('\n');
}
