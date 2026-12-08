/**
 * Which courses a schedule should be built from: the degree audit's open requirements, expanded
 * against the catalog (degree-audit/catalog-comparison.ts), minus anything taken, in progress or
 * already in the Husky Plan for another term. NUpath requirements the catalog can't fill are
 * topped up from Banner's live attribute search (see addNupathCandidates).
 *
 * Pure: no network. The route does the live lookups.
 */
import { courseNumberValue, normalizeCourseCode } from '@/shared/academic/courses';
import { parseTerm } from '@/shared/academic/terms';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import type { PrereqRecord } from '@/shared/catalog/prereq-expr';
import { prettyTitle } from '@/shared/format';
import type { NUpathCode, ParsedDegreeAudit, RequirementCategory } from '@/shared/types/audit';
import type { PlannedTerm, RequirementFill } from '@/shared/types/plan';
import { compareAuditToCatalog, type CourseOption, type OptionEligibility } from '@/features/degree-audit/catalog-comparison';
import { evaluateCoursePrerequisites } from '@/features/degree-audit/tools/prerequisites';
import { auditPrereqRecords, collectOpenItems } from '@/features/degree-audit/tools/records';
import type { LiveSection } from '@/features/class-openings/types';

export type CandidateSource = 'AUDIT' | 'NUPATH_SEARCH' | 'ADDED';

export interface Candidate {
  course: string;
  title: string | null;
  credits: number;
  countsToward: RequirementFill[];
  nupath: NUpathCode[];
  mustTake: boolean;
  eligibility: OptionEligibility | 'ADDED';
  /** Prerequisites couldn't be checked from the loaded catalog data. */
  checkPrerequisites: boolean;
  unlocks: string[];
  source: CandidateSource;
  /** Higher is more useful toward the degree. Only the order matters. */
  priority: number;
  /** One plain sentence on why this course is on the list. */
  why: string;
}

export interface RequirementSlot {
  id: string;
  /** "Finance Electives" */
  requirement: string;
  category: RequirementCategory;
  /** Courses still needed after the Husky Plan's other terms. */
  needed: number;
  /** The NUpath code, for NUpath requirements. */
  nupath: NUpathCode | null;
  /** Options the catalog data could list for it. */
  knownOptions: number;
  /**
   * The audit lists it as "courses with NUpath attribute X", so any course carrying X counts. When the
   * audit names the courses instead (WD: ENGW 3304 or ENGW 3315), a live attribute search must not add others.
   */
  byAttribute?: boolean;
}

export interface CandidatePool {
  candidates: Candidate[];
  slots: RequirementSlot[];
  /** NUpath requirements with few or no catalog options: worth a live attribute search. */
  nupathGaps: RequirementSlot[];
  notes: string[];
  /** Courses already taken, in progress or planned for another term (never suggested). */
  excluded: Set<string>;
}

export interface CandidateOptions {
  /** "Spring 2027" */
  termLabel: string;
  /** The Husky Plan; the entry for termLabel itself is ignored (it is being replaced). */
  huskyPlan?: readonly PlannedTerm[];
  /** Courses the student added by hand. They go in every schedule. */
  include?: string[];
  /** Courses the student removed from the list. */
  exclude?: string[];
  /** Upper limit on candidates sent for live lookup. */
  limit?: number;
}

const CATEGORY_WEIGHT: Record<RequirementCategory, number> = {
  MAJOR: 30,
  CONCENTRATION: 28,
  UNIVERSITY: 24,
  NUPATH: 22,
  MINOR: 18,
  OTHER: 14,
  ELECTIVES: 10,
  COOP: 0,
  TOTAL_HOURS: 0,
  GPA: 0,
  INFORMATIONAL: 0,
};

/**
 * NUpath attributes that must come from the student's own major (a capstone, writing-intensive in the
 * major). The audit lists which courses qualify; a course from another program never counts.
 */
export const IN_MAJOR_NUPATH: ReadonlySet<NUpathCode> = new Set<NUpathCode>(['CE', 'WI']);

const NUPATH_RE = /\b(ND|EI|IC|FQ|SI|AD|DD|ER|WF|WD|WI|EX|CE)\b/;

function nupathOfRequirement(label: string, category: RequirementCategory): NUpathCode | null {
  if (category !== 'NUPATH' && !/nupath/i.test(label)) return null;
  const m = NUPATH_RE.exec(label.replace(/nupath/gi, ''));
  return m ? (m[1] as NUpathCode) : null;
}

const listText = (items: string[]): string => (items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** Planned courses from other terms, as prerequisite records dated to their term. */
export function planRecords(plan: readonly PlannedTerm[] | undefined, exceptTerm: string): PrereqRecord[] {
  return (plan ?? [])
    .filter((t) => t.term !== exceptTerm)
    .flatMap((t) => {
      const term = parseTerm(t.term);
      return t.sections.map((s) => ({ code: s.course, grade: null, status: 'planned' as const, termLabel: t.term, sortKey: term?.sortKey ?? null, source: 'plan' as const }));
    });
}

function whyFor(c: Pick<Candidate, 'mustTake' | 'countsToward' | 'unlocks' | 'checkPrerequisites' | 'eligibility'>): string {
  const names = c.countsToward.map((r) => r.requirement);
  const parts = [c.mustTake ? `The only way left to finish ${listText(names)}` : names.length ? `Counts toward ${listText(names)}` : 'Added by you'];
  if (c.unlocks.length) parts.push(`unlocks ${listText(c.unlocks.slice(0, 3))}`);
  let text = parts.join('; ') + '.';
  if (c.eligibility === 'ELIGIBLE_AFTER_IN_PROGRESS') text += ' Prerequisites are met once your current courses finish.';
  if (c.checkPrerequisites) text += ' Check its prerequisites before registering.';
  return text;
}

function priorityOf(c: Candidate, slots: ReadonlyMap<string, RequirementSlot>): number {
  const weights = c.countsToward.map((r) => CATEGORY_WEIGHT[slots.get(r.id)?.category ?? 'OTHER'] ?? 10);
  let p = weights.length ? Math.max(...weights) : 6;
  if (c.mustTake) p += 25;
  p += 8 * Math.max(0, c.countsToward.length - 1);
  p += 4 * Math.min(3, c.unlocks.length);
  if (c.eligibility === 'ELIGIBLE_NOW') p += 2;
  if (c.checkPrerequisites) p -= 10;
  if (c.source === 'ADDED') p += 100;
  return p;
}

function fromOption(o: CourseOption, slots: ReadonlyMap<string, RequirementSlot>, catalog: CourseCatalog): Candidate | null {
  const countsToward = o.countsToward.filter((r) => slots.has(r.id)).map((r) => ({ id: r.id, requirement: slots.get(r.id)!.requirement }));
  if (!countsToward.length) return null;
  const entry = catalog.get(o.course);
  const c: Candidate = {
    course: o.course,
    title: o.title,
    credits: entry?.hoursMin ?? 4,
    countsToward,
    nupath: o.nupath,
    mustTake: o.mustTake,
    eligibility: o.eligibility,
    checkPrerequisites: o.eligibility === 'CHECK_MANUALLY' || o.eligibility === 'NO_PREREQ_DATA',
    unlocks: o.unlocks,
    source: 'AUDIT',
    priority: 0,
    why: '',
  };
  c.priority = priorityOf(c, slots);
  c.why = whyFor(c);
  return c;
}

/** The candidate list for one term. Without an audit, only the student's own courses are used. */
export function buildCandidates(audit: ParsedDegreeAudit | null, catalog: CourseCatalog, options: CandidateOptions): CandidatePool {
  const include = [...new Set((options.include ?? []).map((c) => normalizeCourseCode(c)).filter((c): c is string => c !== null))].slice(0, 8);
  const exclude = new Set((options.exclude ?? []).map((c) => normalizeCourseCode(c)).filter((c): c is string => c !== null));
  const notes: string[] = [];
  const plannedElsewhere = planRecords(options.huskyPlan, options.termLabel);
  const excluded = new Set<string>([...plannedElsewhere.map((r) => r.code)]);
  const slots = new Map<string, RequirementSlot>();
  const candidates = new Map<string, Candidate>();

  if (audit) {
    for (const c of audit.courses) if (c.countsTowardEarned || c.countsTowardInProgress) excluded.add(c.courseCode);
    const comparison = compareAuditToCatalog(audit, catalog, { planningTerm: options.termLabel, plannedRecords: plannedElsewhere });
    // Requirements already covered by the Husky Plan's other terms need fewer (or no) new courses.
    const plannedFills = new Map<string, number>();
    for (const t of options.huskyPlan ?? []) {
      if (t.term === options.termLabel) continue;
      for (const s of t.sections) for (const f of s.countsToward) plannedFills.set(f.id, (plannedFills.get(f.id) ?? 0) + 1);
    }
    const attributeLists = new Set(collectOpenItems(audit.requirements).filter((i) => i.selectFrom.some((p) => p.kind === 'ATTRIBUTE')).map((i) => i.id));
    for (const r of comparison.requirements) {
      const needed = Math.max(1, r.coursesNeeded ?? 1) - (plannedFills.get(r.id) ?? 0);
      if (needed <= 0) continue;
      const label = prettyTitle(r.item) || prettyTitle(r.requirement);
      slots.set(r.id, {
        id: r.id,
        requirement: label,
        category: r.category,
        needed,
        nupath: nupathOfRequirement(`${r.requirement} ${r.item}`, r.category),
        knownOptions: r.options.length,
        byAttribute: attributeLists.has(r.id),
      });
    }
    const options_ = [...comparison.mustTake, ...comparison.canTakeNow, ...comparison.canTakeAfterInProgress, ...comparison.needsManualCheck];
    for (const o of options_) {
      if (candidates.has(o.course) || exclude.has(o.course) || excluded.has(o.course)) continue;
      const c = fromOption(o, slots, catalog);
      if (c) candidates.set(c.course, c);
    }
    if (comparison.audit.isSample) notes.push('Built from the sample audit.');
  } else {
    notes.push('No degree audit is attached, so only the courses you add are used.');
  }

  for (const code of include) {
    if (excluded.has(code)) {
      notes.push(`${code} is already on your audit or in your Husky Plan for another term, so it was left out.`);
      continue;
    }
    const existing = candidates.get(code);
    const entry = catalog.get(code);
    const c: Candidate = existing
      ? { ...existing, source: 'ADDED' }
      : {
          course: code,
          title: entry?.title ?? null,
          credits: entry?.hoursMin ?? 4,
          countsToward: [],
          nupath: entry?.nupath ?? [],
          mustTake: false,
          eligibility: 'ADDED',
          checkPrerequisites: true,
          unlocks: [],
          source: 'ADDED',
          priority: 0,
          why: '',
        };
    c.priority = priorityOf(c, slots);
    c.why = existing ? `You added it. ${whyFor(c)}` : 'You added it. Check its prerequisites before registering.';
    candidates.set(code, c);
  }

  // Keep the list short enough for one quick live lookup, but give every open requirement a fair share.
  const limit = options.limit ?? 40;
  const sorted = [...candidates.values()].sort((a, b) => b.priority - a.priority || a.course.localeCompare(b.course));
  const keep = new Set<string>(sorted.filter((c) => c.source === 'ADDED' || c.mustTake).map((c) => c.course));
  for (const slot of slots.values()) {
    const share = slot.needed * 4 + 2;
    for (const c of sorted.filter((x) => x.countsToward.some((r) => r.id === slot.id)).slice(0, share)) keep.add(c.course);
  }
  const chosen = sorted.filter((c) => keep.has(c.course)).slice(0, limit);

  const slotList = [...slots.values()];
  const nupathGaps = slotList.filter(
    (s) => s.nupath && s.byAttribute !== false && !IN_MAJOR_NUPATH.has(s.nupath) && chosen.filter((c) => c.countsToward.some((r) => r.id === s.id)).length < s.needed * 4,
  );
  return { candidates: chosen, slots: slotList, nupathGaps, notes, excluded: new Set([...excluded, ...exclude]) };
}

/**
 * Adds courses from Banner's live NUpath search for requirements the catalog couldn't fill.
 * Graduate courses (5000+), anything taken or planned, and other programs' capstones (sections with
 * the CE attribute, which are limited to their own majors) are skipped. A course found for one NUpath
 * also counts toward any other open NUpath requirement its section carries, except the in-major
 * ones (CE, WI), which only the audit's own courses can fill.
 */
export function addNupathCandidates(
  pool: CandidatePool,
  sections: readonly LiveSection[],
  audit: ParsedDegreeAudit | null,
  catalog: CourseCatalog,
  termLabel: string,
  maxPerSlot = 8,
): Candidate[] {
  const slotsByCode = new Map<NUpathCode, RequirementSlot>();
  // Only requirements the audit lists by attribute; one that names its courses takes only those.
  for (const s of pool.slots) if (s.nupath && s.byAttribute !== false && !slotsByCode.has(s.nupath)) slotsByCode.set(s.nupath, s);
  const slotMap = new Map(pool.slots.map((s) => [s.id, s]));
  const byCourse = new Map<string, LiveSection[]>();
  for (const s of sections) {
    const number = courseNumberValue(s.course.split(' ')[1] ?? '');
    if (!Number.isFinite(number) || number >= 5000 || pool.excluded.has(s.course)) continue;
    byCourse.set(s.course, [...(byCourse.get(s.course) ?? []), s]);
  }
  const target = parseTerm(termLabel)?.sortKey ?? null;
  const records = auditPrereqRecords(audit);
  const added: Candidate[] = [];
  const perSlot = new Map<string, number>();
  const existing = new Map(pool.candidates.map((c) => [c.course, c]));

  for (const [course, list] of byCourse) {
    const nupath = [...new Set(list.flatMap((s) => s.nupath))];
    const known = existing.get(course);
    const fills = nupath
      .filter((code) => known || !IN_MAJOR_NUPATH.has(code))
      .map((code) => slotsByCode.get(code))
      .filter((s): s is RequirementSlot => Boolean(s));
    if (!fills.length) continue;
    if (!known && nupath.includes('CE')) continue;
    if (known) {
      for (const slot of fills) if (!known.countsToward.some((r) => r.id === slot.id)) known.countsToward.push({ id: slot.id, requirement: slot.requirement });
      known.nupath = [...new Set([...known.nupath, ...nupath])];
      known.priority = priorityOf(known, slotMap);
      known.why = whyFor(known);
      continue;
    }
    if (fills.every((slot) => (perSlot.get(slot.id) ?? 0) >= maxPerSlot)) continue;
    const { snapshot } = evaluateCoursePrerequisites(course, records, target, catalog);
    if (snapshot.status === 'NOT_SATISFIED') continue;
    const checkPrerequisites = snapshot.status === 'NO_DATA' || snapshot.status === 'NEEDS_MANUAL_CHECK';
    const c: Candidate = {
      course,
      title: list[0].title || null,
      credits: list[0].credits ?? catalog.get(course)?.hoursMin ?? 4,
      countsToward: fills.map((s) => ({ id: s.id, requirement: s.requirement })),
      nupath,
      mustTake: false,
      eligibility: snapshot.status === 'SATISFIED_PENDING_IN_PROGRESS' ? 'ELIGIBLE_AFTER_IN_PROGRESS' : checkPrerequisites ? 'NO_PREREQ_DATA' : 'ELIGIBLE_NOW',
      checkPrerequisites,
      unlocks: [],
      source: 'NUPATH_SEARCH',
      priority: 0,
      why: '',
    };
    // Lower-level courses rarely have hidden prerequisites; prefer them when the catalog can't say.
    c.priority = priorityOf(c, slotMap) - (checkPrerequisites && courseNumberValue(course.split(' ')[1]) >= 3000 ? 6 : 0);
    c.why = `${whyFor(c)} Found by its NUpath attribute in Northeastern's live class search.`;
    added.push(c);
    for (const slot of fills) perSlot.set(slot.id, (perSlot.get(slot.id) ?? 0) + 1);
  }
  return added;
}
