/** check_course_prerequisites: catalog prerequisites evaluated against the audit record. */
import { normalizeCourseCode } from '@/shared/academic/courses';
import { patternMatches } from '@/shared/academic/patterns';
import { parseTerm } from '@/shared/academic/terms';
import type { CatalogCourse, CourseCatalog } from '@/shared/catalog/catalog';
import { describeNode, evaluatePrereqs, statusFromScore, unmetRequirements, type EvaluatedNode, type PrereqRecord, type PrereqStatus } from '@/shared/catalog/prereq-expr';
import { prettyTitle } from '@/shared/format';
import { auditPrereqRecords, collectOpenItems } from '@/features/degree-audit/tools/records';
import type { ToolContext } from '@/shared/tools/tool-context';

export type PrerequisiteSnapshotStatus = PrereqStatus | 'NO_DATA' | 'NONE_LISTED';

export interface PrerequisiteSnapshot {
  status: PrerequisiteSnapshotStatus;
  missing: string[];
  notes: string[];
}

function collectNotes(e: EvaluatedNode, out: string[] = []): string[] {
  if (e.kind === 'course' && e.note && (e.score >= 3 || e.outcome === 'GRADE_TOO_LOW')) {
    const line = `${e.code}: ${e.note}`;
    if (!out.includes(line)) out.push(line);
  }
  for (const item of e.items ?? []) collectNotes(item, out);
  return out;
}

function satisfiedLeaves(e: EvaluatedNode, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  if (e.kind === 'course' && e.satisfiedBy && e.score >= 3) {
    out.push({ prerequisite: e.code, satisfied_by: e.satisfiedBy.code, grade: e.satisfiedBy.grade, term: e.satisfiedBy.term, status: e.satisfiedBy.status, source: e.satisfiedBy.source });
  }
  for (const item of e.items ?? []) satisfiedLeaves(item, out);
  return out;
}

export function evaluateCoursePrerequisites(
  code: string,
  records: readonly PrereqRecord[],
  targetSortKey: number | null,
  catalog: CourseCatalog,
): { snapshot: PrerequisiteSnapshot; evaluated: EvaluatedNode | null; entry: CatalogCourse | undefined } {
  const entry = catalog.get(code);
  if (!entry || !entry.prerequisitesKnown) return { snapshot: { status: 'NO_DATA', missing: [], notes: [] }, evaluated: null, entry };
  if (!entry.prereqTree) return { snapshot: { status: 'NONE_LISTED', missing: [], notes: [] }, evaluated: null, entry };
  const evaluated = evaluatePrereqs(entry.prereqTree, records, targetSortKey);
  return { snapshot: { status: statusFromScore(evaluated.score), missing: unmetRequirements(evaluated), notes: collectNotes(evaluated) }, evaluated, entry };
}

export const PREREQ_STATUS_TEXT: Record<string, string> = {
  SATISFIED: 'prerequisites met',
  SATISFIED_PENDING_IN_PROGRESS: 'met once in-progress courses finish',
  SATISFIED_IF_PLANNED: 'met only if planned courses come first',
  NEEDS_MANUAL_CHECK: 'needs a manual check',
  NOT_SATISFIED: 'prerequisites not met yet',
  NO_DATA: 'no prerequisite data loaded',
  NONE_LISTED: 'no prerequisites listed',
  ALREADY_COMPLETED: 'already completed',
  ALREADY_IN_PROGRESS: 'already in progress',
  CATALOG_ONLY: 'catalog prerequisites (no audit attached)',
  INVALID_COURSE_CODE: 'not a course code',
};

export interface PrerequisiteToolInput {
  target_course: string;
  completed_and_in_progress_courses?: string[];
  planned_term?: string;
}

export function checkCoursePrerequisites(input: PrerequisiteToolInput, ctx: ToolContext): { result: Record<string, unknown>; summary: string } {
  const code = normalizeCourseCode(input.target_course);
  if (!code) {
    return { result: { target_course: input.target_course, status: 'INVALID_COURSE_CODE', message: 'Use a course code such as "FINA 4390".' }, summary: `Not a course code: ${input.target_course}` };
  }
  const { audit, catalog } = ctx;
  const records = auditPrereqRecords(audit);
  const onAuditCodes = new Set(records.map((r) => r.code));
  const unverified: string[] = [];
  const hypothetical: PrereqRecord[] = [];
  for (const raw of input.completed_and_in_progress_courses ?? []) {
    const c = normalizeCourseCode(raw);
    if (!c || onAuditCodes.has(c) || unverified.includes(c)) continue;
    unverified.push(c);
    hypothetical.push({ code: c, grade: null, status: 'planned', termLabel: null, sortKey: null, source: 'student_listed' });
  }
  const planned = input.planned_term ? parseTerm(input.planned_term) : null;
  const target = planned && planned.year !== null ? planned.sortKey : null;
  const { snapshot, evaluated, entry } = evaluateCoursePrerequisites(code, [...records, ...hypothetical], target, catalog);

  const attempts = audit?.courses.filter((c) => c.courseCode === code) ?? [];
  const done = attempts.find((c) => c.countsTowardEarned);
  const inProgress = attempts.find((c) => c.countsTowardInProgress);
  let status: string = snapshot.status;
  if (!audit && snapshot.status !== 'NO_DATA' && snapshot.status !== 'NONE_LISTED') status = 'CATALOG_ONLY';
  if (done) status = 'ALREADY_COMPLETED';
  else if (inProgress) status = 'ALREADY_IN_PROGRESS';

  const countsToward = audit
    ? collectOpenItems(audit.requirements)
        .filter((i) => i.selectFrom.some((p) => patternMatches(p, code, entry?.nupath) === true) && !i.notFrom.some((p) => patternMatches(p, code) === true))
        .map((i) => ({ id: i.id, requirement: `${prettyTitle(i.blockTitle)} › ${prettyTitle(i.label)}`, cite: `[§${i.id}]` }))
    : [];

  const subject = code.split(' ')[0].toLowerCase();
  const result: Record<string, unknown> = {
    target_course: code,
    status,
    catalog: entry
      ? {
          title: entry.title || null,
          hours: entry.hoursText,
          prerequisites_text: entry.prerequisitesKnown ? entry.prerequisitesText : null,
          prerequisite_logic: entry.prereqTree ? describeNode(entry.prereqTree) : null,
          nupath: entry.nupath,
          notes: entry.notes,
          edition: catalog.edition,
        }
      : null,
    satisfied_by: evaluated ? satisfiedLeaves(evaluated) : [],
    missing: snapshot.missing,
    notes: snapshot.notes,
    target_on_audit: done
      ? { status: 'completed', grade: done.grade, term: done.term?.label ?? null }
      : inProgress
        ? { status: 'in_progress', term: inProgress.term?.label ?? null }
        : null,
    counts_toward_open_items: countsToward,
    unverified_courses: unverified,
    planned_term: planned?.label ?? null,
    verify:
      snapshot.status === 'NO_DATA'
        ? `No prerequisite data is loaded for ${code}. Check its course description at catalog.northeastern.edu/course-descriptions/${subject}/ or the course details in Banner before registering.`
        : 'Banner enforces prerequisites at registration and can add restrictions (major, class standing, campus) that the catalog text does not show.',
  };
  return { result, summary: `${code}: ${PREREQ_STATUS_TEXT[status] ?? status}` };
}
