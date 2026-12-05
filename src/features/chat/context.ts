/** De-identified, brief-shaped view of the audit that is injected into the system prompt. */
import type { AdvisorAuditContext, AdvisorCourseRef, AdvisorRequirementBlock, AdvisorRequirementItem, AuditCourse, ParsedDegreeAudit, RequirementBlock } from '@/shared/types/audit';
import { describePattern } from '@/shared/academic/patterns';
import { prettyTitle } from '@/shared/format';

const GROUPED = new Set(['MAJOR', 'CONCENTRATION', 'MINOR', 'COOP', 'UNIVERSITY', 'OTHER']);

export function buildAdvisorContext(audit: ParsedDegreeAudit, maxOptions = 30): AdvisorAuditContext {
  const byKey = new Map(audit.courses.map((c) => [c.key, c]));
  const label = (c: AuditCourse) => `${c.courseCode}${c.grade ? ` (${c.grade}, ${c.term?.label ?? 'transfer'})` : ''}`;
  const codes = (keys: string[]) => [...new Set(keys.map((k) => byKey.get(k)).filter((c): c is AuditCourse => c !== undefined).map(label))];
  const ref = (c: AuditCourse): AdvisorCourseRef => ({ course: c.courseCode, title: c.title, term: c.term?.label ?? null, credits: c.credits, grade: c.grade, status: c.status, applied_to: c.appliedTo });

  const toBlock = (b: RequirementBlock): AdvisorRequirementBlock => {
    const items: AdvisorRequirementItem[] = b.subRequirements.map((s) => ({
      id: s.id,
      label: prettyTitle(s.label),
      status: s.status,
      needs: s.needs?.text ?? null,
      courses: codes(s.courseKeys),
      select_from: s.selectFrom.slice(0, maxOptions).map(describePattern),
      select_from_total: s.selectFrom.length,
      not_from: s.notFrom.map(describePattern),
      nupath: s.nupathCode,
      alternative_to_previous: s.alternativeToPrevious,
    }));
    if (!b.subRequirements.length && (b.courseKeys.length || b.selectFrom.length)) {
      items.push({
        id: b.id, label: prettyTitle(b.title), status: b.status, needs: b.needs?.text ?? null, courses: codes(b.courseKeys),
        select_from: b.selectFrom.slice(0, maxOptions).map(describePattern), select_from_total: b.selectFrom.length,
        not_from: b.notFrom.map(describePattern), nupath: null, alternative_to_previous: false,
      });
    }
    return {
      id: b.id, title: prettyTitle(b.title), category: b.category, status: b.status, required_hours: b.requiredHours,
      earned_hours: b.earnedHours, in_progress_hours: b.inProgressHours, needs: b.needs?.text ?? null, notes: b.notes, items,
    };
  };

  const grouped = audit.requirements.filter((b) => GROUPED.has(b.category));
  const totals = audit.requirements.find((b) => b.category === 'TOTAL_HOURS');
  const gpaBlocks = audit.requirements.filter((b) => b.category === 'GPA');
  const electives = audit.requirements.filter((b) => b.category === 'ELECTIVES');
  const header = audit.header;

  return {
    student_info: {
      program: header.degree ? prettyTitle(header.degree) : header.majors[0] ? prettyTitle(header.majors[0]) : null,
      program_code: header.programCode,
      catalog_year: header.catalogYear,
      college: header.college ? prettyTitle(header.college) : null,
      majors: header.majors.map(prettyTitle),
      concentrations: header.concentrations.map(prettyTitle),
      minors: header.minors.map(prettyTitle),
      expected_graduation: header.expectedGraduation?.raw ?? null,
      expected_graduation_status: header.expectedGraduation?.status ?? null,
      class_standing: audit.classStanding,
      audit_prepared: header.preparedAt,
      overall_status: header.overallStatus,
      is_sample: header.isSample,
    },
    gpa_summary: {
      cumulative: audit.gpa.cumulative,
      required_minimum: audit.gpa.requiredMinimum,
      meets_minimum: audit.gpa.meetsMinimum,
      other_gpa_requirements: gpaBlocks.map((b) => ({ id: b.id, title: prettyTitle(b.title), status: b.status, value: b.gpa?.value ?? null })),
    },
    credit_totals: {
      required: audit.credits.required,
      required_source: audit.credits.requiredSource,
      earned: audit.credits.earned,
      in_progress: audit.credits.inProgress,
      remaining: audit.credits.remainingAfterInProgress,
      remaining_if_in_progress_not_completed: audit.credits.remainingExcludingInProgress,
      transfer_earned: audit.credits.transferEarned,
      audit_needs: audit.credits.auditNeeds,
      source_requirement: totals?.id ?? null,
    },
    nupath_status: {
      satisfied: audit.nupath.filter((n) => n.status === 'SATISFIED').map((n) => n.code),
      in_progress: audit.nupath.filter((n) => n.status === 'IN_PROGRESS').map((n) => n.code),
      remaining: audit.nupath.filter((n) => n.status === 'REMAINING').map((n) => n.code),
      not_found_on_audit: audit.nupath.filter((n) => n.status === 'NOT_FOUND').map((n) => n.code),
      detail: audit.nupath.map((n) => ({
        code: n.code, name: n.name, status: n.status, courses: n.satisfiedBy, needs: n.needs?.text ?? null,
        cite: n.source ? n.source.subRequirementId ?? n.source.requirementId : null,
      })),
    },
    major_requirements: {
      fulfilled: grouped.filter((b) => b.status === 'OK' || b.status === 'NA').map(toBlock),
      in_progress: grouped.filter((b) => b.status === 'IP').map(toBlock),
      unfulfilled: grouped.filter((b) => b.status === 'NO').map(toBlock),
    },
    general_electives: {
      requirement_ids: electives.map((b) => b.id),
      hours: electives.length ? electives.reduce((a, b) => a + (b.earnedHours ?? 0), 0) : null,
      courses: [...new Set(electives.flatMap((b) => codes(b.courseKeys)))],
    },
    completed_courses: audit.courses.filter((c) => c.status === 'COMPLETED' || c.status === 'TRANSFER').map(ref),
    in_progress_courses: audit.courses.filter((c) => c.status === 'IN_PROGRESS').map(ref),
    other_course_attempts: audit.courses.filter((c) => !['COMPLETED', 'TRANSFER', 'IN_PROGRESS'].includes(c.status)).map(ref),
    citation_ids: audit.requirements.flatMap((b) => [b.id, ...b.subRequirements.map((s) => s.id)]),
  };
}
