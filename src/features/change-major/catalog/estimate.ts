/**
 * A what-if audit estimated from the online catalog, for students who type a major's name instead
 * of uploading a myPAWS what-if audit.
 *
 * It re-sorts the student's own course record (from their current audit) into the new program's
 * requirements as the catalog lists them, the way DARS would in the simplest case: required courses
 * first, then "pick N" lists, each course used once. Courses that fill nothing become general
 * electives. NUpath and universitywide requirements carry over unchanged.
 *
 * The result is a ParsedDegreeAudit, so comparePrograms() and the Change of major tab treat it like an
 * uploaded what-if audit. It carries `catalogEstimate` so every view can say it is an estimate.
 * No network and no AI model here: the caller fetches the catalog page.
 */
import type { AuditCourse, CoursePattern, NeedsSummary, ParsedDegreeAudit, RequirementBlock, SubRequirement, SubRequirementStatus } from '@/shared/types/audit';
import { patternMatches } from '@/shared/academic/patterns';
import type { CatalogGroup, CatalogRequirements } from '@/features/change-major/catalog/requirements';
import { collegeForPath, type CatalogProgram } from '@/features/change-major/catalog/programs';

export const CATALOG_ORIGIN = 'https://catalog.northeastern.edu';

export interface CatalogEstimateSource {
  program: string;
  url: string;
  edition: string | null;
  checkedAt: string;
}

/** A what-if audit built from the catalog. Saved and compared like an uploaded one. */
export type CatalogWhatIf = ParsedDegreeAudit & { catalogEstimate: CatalogEstimateSource };

export function catalogSourceOf(audit: ParsedDegreeAudit): CatalogEstimateSource | null {
  return (audit as Partial<CatalogWhatIf>).catalogEstimate ?? null;
}

/** Blocks that stay the same whichever major the student is in. */
const CARRY_OVER = new Set(['NUPATH', 'UNIVERSITY']);
const MAX_OPTIONS = 40;
const STANDARD_COURSE_SH = 4;

const counts = (c: AuditCourse): boolean => c.countsTowardEarned || c.countsTowardInProgress;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function fits(patterns: readonly CoursePattern[], course: AuditCourse): boolean {
  return patterns.some((p) => patternMatches(p, course.courseCode) === true);
}

function slotPattern(alternatives: readonly CoursePattern[]): CoursePattern {
  if (alternatives.length === 1) return alternatives[0];
  return { raw: alternatives.map((p) => p.raw).join(' or '), kind: 'TEXT' };
}

export function estimateWhatIf(current: ParsedDegreeAudit, program: CatalogProgram, reqs: CatalogRequirements, checkedAt = new Date()): CatalogWhatIf {
  // One attempt per course code: a finished attempt before an in-progress one.
  const pool: AuditCourse[] = [];
  const seenCode = new Set<string>();
  for (const c of [...current.courses].filter(counts).sort((a, b) => Number(a.countsTowardInProgress) - Number(b.countsTowardInProgress))) {
    if (seenCode.has(c.courseCode)) continue;
    seenCode.add(c.courseCode);
    pool.push(c);
  }
  const used = new Set<AuditCourse>();
  const appliedTo = new Map<AuditCourse, string[]>();
  const apply = (c: AuditCourse, id: string) => {
    used.add(c);
    appliedTo.set(c, [...(appliedTo.get(c) ?? []), id]);
  };
  const take = (patterns: readonly CoursePattern[]): AuditCourse | null => pool.find((c) => !used.has(c) && fits(patterns, c)) ?? null;

  const blocks: RequirementBlock[] = [];
  const work: Array<{ group: CatalogGroup; sub: SubRequirement }> = [];
  reqs.sections.forEach((section, si) => {
    const id = `C${String(si + 1).padStart(2, '0')}`;
    const subs: SubRequirement[] = section.groups.map((group, gi) => {
      const sub: SubRequirement = {
        id: `${id}.${gi + 1}`,
        label: group.label,
        number: gi + 1,
        status: 'UNKNOWN',
        rawMarker: null,
        alternativeToPrevious: false,
        needs: null,
        selectFrom: [],
        notFrom: [],
        courseKeys: [],
        earnedHours: null,
        inProgressHours: null,
        nupathCode: null,
        notes: group.instruction ? [group.instruction] : [],
        sourceLine: 0,
      };
      work.push({ group, sub });
      return sub;
    });
    blocks.push({
      id, title: section.title, status: 'NO', category: 'MAJOR', alternativeToPrevious: false, requiredHours: null, earnedHours: null,
      inProgressHours: null, needs: null, gpa: null, subRequirements: subs, courseKeys: [], selectFrom: [], notFrom: [], notes: [], sourceLine: 0,
    });
  });

  // Required courses first, so a "pick N" list never takes a course a required slot needs.
  const filled = new Map<SubRequirement, AuditCourse[]>();
  const openSlots = new Map<SubRequirement, CoursePattern[][]>();
  for (const { group, sub } of work) {
    if (group.kind !== 'ALL') continue;
    const got: AuditCourse[] = [];
    const open: CoursePattern[][] = [];
    let openHours = 0;
    for (const slot of group.slots) {
      const c = take(slot.alternatives);
      if (c) {
        apply(c, sub.id);
        got.push(c);
      } else {
        open.push(slot.alternatives);
        openHours += slot.hours;
      }
    }
    filled.set(sub, got);
    openSlots.set(sub, open);
    sub.needs = open.length ? { courses: open.length, hours: openHours, text: plural(open.length, 'course') } : null;
    sub.selectFrom = open.map(slotPattern);
  }
  for (const { group, sub } of work) {
    if (group.kind !== 'CHOOSE') continue;
    const got: AuditCourse[] = [];
    const enough = () =>
      group.needCourses !== null ? got.length >= group.needCourses : group.needHours !== null ? got.reduce((t, c) => t + c.credits, 0) >= group.needHours : got.length >= 1;
    while (!enough()) {
      const c = take(group.options);
      if (!c) break;
      apply(c, sub.id);
      got.push(c);
    }
    filled.set(sub, got);
    let needs: NeedsSummary | null = null;
    if (!enough()) {
      if (group.needCourses !== null) {
        const n = group.needCourses - got.length;
        needs = { courses: n, hours: null, text: plural(n, 'course') };
      } else {
        const h = (group.needHours ?? STANDARD_COURSE_SH) - got.reduce((t, c) => t + c.credits, 0);
        needs = { courses: null, hours: h, text: `${h} SH` };
      }
    }
    sub.needs = needs;
    const usedCodes = new Set(got.map((c) => c.courseCode));
    sub.selectFrom = group.options.filter((p) => !(p.kind === 'EXACT' && usedCodes.has(`${p.subject} ${p.number}`))).slice(0, MAX_OPTIONS);
  }

  // Status, hours and course keys per part and per block.
  for (const { sub } of work) {
    const got = filled.get(sub) ?? [];
    sub.courseKeys = got.map((c) => c.key);
    sub.earnedHours = got.filter((c) => c.countsTowardEarned).reduce((t, c) => t + c.credits, 0);
    sub.inProgressHours = got.filter((c) => c.countsTowardInProgress).reduce((t, c) => t + c.credits, 0);
    const status: SubRequirementStatus = sub.needs ? 'INCOMPLETE' : got.some((c) => c.countsTowardInProgress) ? 'IN_PROGRESS' : 'COMPLETE';
    sub.status = status;
  }
  for (const b of blocks) {
    const states = b.subRequirements.map((s) => s.status);
    b.status = states.every((s) => s === 'COMPLETE') ? 'OK' : states.some((s) => s === 'INCOMPLETE') ? 'NO' : 'IP';
    b.earnedHours = b.subRequirements.reduce((t, s) => t + (s.earnedHours ?? 0), 0);
    b.inProgressHours = b.subRequirements.reduce((t, s) => t + (s.inProgressHours ?? 0), 0);
  }

  // Everything else that counts becomes a general elective.
  const electives: RequirementBlock = {
    id: 'C99', title: 'General Electives', status: 'OPT', category: 'ELECTIVES', alternativeToPrevious: false, requiredHours: null, earnedHours: null,
    inProgressHours: null, needs: null, gpa: null, subRequirements: [], courseKeys: [], selectFrom: [], notFrom: [], notes: [], sourceLine: 0,
  };
  const carried = current.requirements.filter((b) => CARRY_OVER.has(b.category));
  const carriedIds = new Set<string>(carried.flatMap((b) => [b.id, ...b.subRequirements.map((s) => s.id)]));
  const courses: AuditCourse[] = current.courses.map((c) => {
    const keep = c.appliedTo.filter((id) => carriedIds.has(id));
    const mine = appliedTo.get(c) ?? [];
    const next = { ...c, appliedTo: [...keep, ...mine] };
    if (counts(c) && mine.length === 0 && !c.appliedTo.some((id) => carried.some((b) => b.category === 'UNIVERSITY' && (b.id === id || b.subRequirements.some((s) => s.id === id))))) {
      next.appliedTo.push(electives.id);
      electives.courseKeys.push(c.key);
    }
    return next;
  });

  const required = reqs.totalHours ?? current.credits.required;
  const { earned, inProgress } = current.credits;
  const college = collegeForPath(program.path);
  return {
    ...current,
    header: {
      ...current.header,
      studentName: null,
      programCode: null,
      catalogYear: reqs.edition,
      college,
      degree: program.name,
      majors: [program.name],
      concentrations: [],
      minors: [],
      overallStatus: 'INCOMPLETE',
      isSample: false,
    },
    credits: {
      ...current.credits,
      required,
      requiredSource: reqs.totalHours ? 'AUDIT' : 'DEFAULT',
      remainingAfterInProgress: Math.max(0, required - earned - inProgress),
      remainingExcludingInProgress: Math.max(0, required - earned),
      auditNeeds: null,
    },
    requirements: [...carried, ...blocks, electives],
    courses,
    parseReport: { ...current.parseReport, method: 'DETERMINISTIC', fileName: null, confidence: 'HIGH', warnings: [], checks: [] },
    catalogEstimate: { program: program.name, url: `${CATALOG_ORIGIN}${program.path}`, edition: reqs.edition, checkedAt: checkedAt.toISOString() },
  };
}
