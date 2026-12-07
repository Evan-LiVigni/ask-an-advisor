/**
 * The degree audit's advisor tools. The chat's tool registry picks these up automatically,
 * so adding a tool here needs no change anywhere else.
 */
import { formatSh } from '@/shared/format';
import { toolFailure as fail, type AdvisorTool } from '@/shared/tools/types';
import { compareAuditToCatalog, comparisonToolView } from '@/features/degree-audit/catalog-comparison';
import { checkCoursePrerequisites } from '@/features/degree-audit/tools/prerequisites';
import { calculateCreditProjection, type PlannedCourseInput } from '@/features/degree-audit/tools/projection';
import { getRemainingRequirements } from '@/features/degree-audit/tools/requirements';

function parsePlanned(value: unknown): PlannedCourseInput[] | null {
  if (!Array.isArray(value)) return null;
  const out: PlannedCourseInput[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const v = item as Record<string, unknown>;
    if (typeof v.course !== 'string' || typeof v.term !== 'string') return null;
    out.push({ course: v.course, term: v.term, ...(typeof v.credits === 'number' ? { credits: v.credits } : {}) });
  }
  return out;
}

export const degreeAuditTools: AdvisorTool[] = [
  {
    label: 'Checking open requirements',
    personal: true,
    definition: {
      name: 'get_remaining_requirements',
      description:
        "Lists what is still open on the student's degree audit for a category: each open item's NEEDS line, courses already applied, SELECT FROM options with prerequisite eligibility from catalog data, and the citation ID. Call it before recommending courses or answering 'what do I have left'. category: all, nupath, major, concentration, minor, coop, university, electives, gpa, total_hours; a requirement ID such as R08 or R08.2; or a name such as 'Fintech'.",
      input_schema: {
        type: 'object',
        properties: { category: { type: 'string', description: "Category, requirement ID, or name, e.g. 'all', 'nupath', 'R09.3', 'Marketing'." } },
        required: ['category'],
        additionalProperties: false,
      },
    },
    run(input, ctx) {
      const category = typeof input.category === 'string' ? input.category : 'all';
      const result = getRemainingRequirements(category, ctx);
      if ('error' in result) return fail(String(result.error));
      return { ok: true, result, summary: `${result.open_count as number} open item(s): ${String(result.matched ?? category).slice(0, 60)}`, escalations: [] };
    },
  },
  {
    label: 'Projecting credits',
    personal: true,
    definition: {
      name: 'calculate_credit_projection',
      description:
        "Deterministic what-if calculator. Given planned courses by term, returns projected semester hours against the audit's requirement, per-term loads with overload / co-op / full-time flags, prerequisite sequencing across the plan, which open requirements each course could satisfy, NUpath coverage, and a graduation check against the target term. Use it for ANY credit arithmetic or schedule question; never add or subtract credits yourself. Use 'ELECTIVE' (optionally 'ELECTIVE (EI)') for an unspecified elective.",
      input_schema: {
        type: 'object',
        properties: {
          planned_courses: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                course: { type: 'string', description: "Course code such as 'FINA 4390', or 'ELECTIVE'." },
                term: { type: 'string', description: "Term such as 'Fall 2027', 'Summer 2 2027', 'Spring 2028'." },
                credits: { type: 'number', description: 'Only when the student stated the hours; otherwise omit and the catalog or 4 SH standard is used.' },
              },
              required: ['course', 'term'],
              additionalProperties: false,
            },
          },
          count_in_progress: { type: 'boolean', description: 'Count in-progress and registered courses as completed (default true).' },
          coop_terms: { type: 'array', items: { type: 'string' }, description: "Override the student's co-op terms for this what-if only." },
        },
        required: ['planned_courses'],
        additionalProperties: false,
      },
    },
    run(input, ctx) {
      const planned = parsePlanned(input.planned_courses);
      if (!planned) return fail('planned_courses must be an array of { course, term, credits? } objects.');
      const coopTerms = Array.isArray(input.coop_terms) ? input.coop_terms.filter((t): t is string => typeof t === 'string') : undefined;
      const { result, escalations, summary } = calculateCreditProjection({ planned_courses: planned, count_in_progress: input.count_in_progress !== false, coop_terms: coopTerms }, ctx);
      if ('error' in result) return fail(String(result.error));
      return { ok: true, result: { ...result, escalations }, summary, escalations };
    },
  },
  {
    label: 'Checking prerequisites',
    personal: false,
    definition: {
      name: 'check_course_prerequisites',
      description:
        "Checks a course's catalog prerequisites against the audit (completed courses with grades, in-progress courses) and optional hypothetical courses. Returns SATISFIED, SATISFIED_PENDING_IN_PROGRESS, SATISFIED_IF_PLANNED, NEEDS_MANUAL_CHECK, NOT_SATISFIED, NO_DATA (no prerequisite data loaded: say so), NONE_LISTED, ALREADY_COMPLETED or ALREADY_IN_PROGRESS, plus what is missing.",
      input_schema: {
        type: 'object',
        properties: {
          target_course: { type: 'string', description: "Course code, e.g. 'MKTG 3402'." },
          completed_and_in_progress_courses: {
            type: 'array',
            items: { type: 'string' },
            description: "Optional. Leave out to use the audit's record. Courses listed here that are NOT on the audit are treated as hypothetical and reported as unverified.",
          },
          planned_term: { type: 'string', description: "Optional term the student would take it, e.g. 'Fall 2027'; decides whether in-progress courses finish in time." },
        },
        required: ['target_course'],
        additionalProperties: false,
      },
    },
    run(input, ctx) {
      if (typeof input.target_course !== 'string') return fail('target_course is required.');
      const listed = Array.isArray(input.completed_and_in_progress_courses)
        ? input.completed_and_in_progress_courses.filter((c): c is string => typeof c === 'string')
        : undefined;
      const { result, summary } = checkCoursePrerequisites(
        { target_course: input.target_course, completed_and_in_progress_courses: listed, planned_term: typeof input.planned_term === 'string' ? input.planned_term : undefined },
        ctx,
      );
      return { ok: true, result, summary, escalations: [] };
    },
  },
  {
    label: 'Reading credit totals',
    personal: true,
    definition: {
      name: 'get_credit_summary',
      description: "Returns the audit's credit totals (required, earned, in progress, remaining), transfer hours, class standing, cumulative GPA, expected graduation, and the citation ID. Numbers are read from the audit, not computed.",
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
    },
    run(input, ctx) {
      const a = ctx.audit;
      if (!a) return fail('No degree audit is attached.');
      const totals = a.requirements.find((b) => b.category === 'TOTAL_HOURS');
      const result = {
        required_sh: a.credits.required,
        required_source: a.credits.requiredSource,
        earned_sh: a.credits.earned,
        in_progress_sh: a.credits.inProgress,
        remaining_after_in_progress_sh: a.credits.remainingAfterInProgress,
        remaining_if_in_progress_not_completed_sh: a.credits.remainingExcludingInProgress,
        transfer_sh: a.credits.transferEarned,
        northeastern_sh: a.credits.northeasternEarned,
        audit_needs_sh: a.credits.auditNeeds,
        class_standing: a.classStanding,
        cumulative_gpa: a.gpa.cumulative,
        gpa_minimum: a.gpa.requiredMinimum,
        expected_graduation: a.header.expectedGraduation?.raw ?? null,
        cite: totals ? `[§${totals.id}]` : null,
        reconciliation: a.parseReport.checks.filter((c) => ['required-hours', 'earned-vs-courses', 'remaining-math'].includes(c.id)).map((c) => ({ check: c.label, passed: c.passed })),
      };
      return { ok: true, result, summary: `${formatSh(a.credits.earned)} earned, ${formatSh(a.credits.inProgress)} in progress, ${formatSh(a.credits.remainingAfterInProgress)} SH to go`, escalations: [] };
    },
  },
  {
    label: 'Comparing your audit with the catalog',
    personal: true,
    definition: {
      name: 'compare_audit_to_catalog',
      description:
        "Compares the student's whole degree audit with the course catalog. Returns the courses they must take (the only way left to finish a requirement), courses that count toward an open requirement and can be taken now, ones that open up once current courses finish, ones whose prerequisites are missing (with what's missing and what unlocks them), courses that could count twice, and where the audit and catalog disagree. Use it for 'what should I take next', 'what can I take this term' and 'what am I eligible for'. term: the term being planned, such as 'Fall 2027' (defaults to the planning term the student set); in-progress courses count as finished by then.",
      input_schema: {
        type: 'object',
        properties: {
          term: { type: 'string', description: "Term being planned, e.g. 'Fall 2027'. Leave out to use the student's planning term." },
          limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Most courses to list in each group (default 15).' },
        },
        additionalProperties: false,
      },
    },
    run(input, ctx) {
      if (!ctx.audit) return fail('No degree audit is attached, so there is nothing to compare with the catalog.');
      const term = typeof input.term === 'string' && input.term.trim() ? input.term.trim() : ctx.context.planningTerm;
      const limit = Math.min(30, Math.max(1, Math.round(Number(input.limit) || 15)));
      const comparison = compareAuditToCatalog(ctx.audit, ctx.catalog, { planningTerm: term });
      return {
        ok: true,
        result: comparisonToolView(comparison, limit),
        summary: `${comparison.mustTake.length} must-take, ${comparison.canTakeNow.length} can take now`,
        escalations: [],
      };
    },
  },
];
