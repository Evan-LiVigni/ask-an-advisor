/** Tool definitions (JSON Schema for the Claude API) and the deterministic dispatcher. */
import type { AdvisorMode } from '../../types/audit';
import type { EscalationFlag, ToolName } from '../../types/chat';
import { formatSh } from '../format';
import { lookupNuPolicy } from '../nu-curriculum';
import { checkCoursePrerequisites } from './prerequisites';
import { calculateCreditProjection, type PlannedCourseInput } from './projection';
import { getRemainingRequirements } from './requirements';
import type { ToolContext } from './tool-context';

export interface ToolDefinition {
  name: ToolName;
  description: string;
  input_schema: Record<string, unknown>;
}

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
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
  {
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
  {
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
  {
    name: 'get_credit_summary',
    description: "Returns the audit's credit totals (required, earned, in progress, remaining), transfer hours, class standing, cumulative GPA, expected graduation, and the citation ID. Numbers are read from the audit, not computed.",
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'lookup_nu_policy',
    description:
      'Searches the catalog-checked Northeastern policy base: credit loads, overloads, co-op course limits, NUpath counting, transfer credit, probation, prerequisites, BSBA concentrations, DARS audit codes. Returns rules with citations. Use it instead of answering policy questions from memory.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
  },
];

const PERSONAL_TOOLS = new Set<ToolName>(['get_remaining_requirements', 'calculate_credit_projection', 'get_credit_summary']);

export function toolsForMode(mode: AdvisorMode): ToolDefinition[] {
  return mode === 'PERSONALIZED' ? TOOL_DEFINITIONS : TOOL_DEFINITIONS.filter((t) => !PERSONAL_TOOLS.has(t.name));
}

export const TOOL_LABELS: Record<ToolName, string> = {
  get_remaining_requirements: 'Checking open requirements',
  calculate_credit_projection: 'Projecting credits',
  check_course_prerequisites: 'Checking prerequisites',
  get_credit_summary: 'Reading credit totals',
  lookup_nu_policy: 'Looking up Northeastern policy',
};

export interface ToolOutcome {
  ok: boolean;
  result: unknown;
  summary: string;
  escalations: EscalationFlag[];
}

const fail = (message: string): ToolOutcome => ({ ok: false, result: { error: message }, summary: message, escalations: [] });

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

export function runTool(name: string, rawInput: unknown, ctx: ToolContext): ToolOutcome {
  const input = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  try {
    switch (name) {
      case 'get_credit_summary': {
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
      }
      case 'get_remaining_requirements': {
        const category = typeof input.category === 'string' ? input.category : 'all';
        const result = getRemainingRequirements(category, ctx);
        if ('error' in result) return fail(String(result.error));
        return { ok: true, result, summary: `${result.open_count as number} open item(s): ${String(result.matched ?? category).slice(0, 60)}`, escalations: [] };
      }
      case 'calculate_credit_projection': {
        const planned = parsePlanned(input.planned_courses);
        if (!planned) return fail('planned_courses must be an array of { course, term, credits? } objects.');
        const coopTerms = Array.isArray(input.coop_terms) ? input.coop_terms.filter((t): t is string => typeof t === 'string') : undefined;
        const { result, escalations, summary } = calculateCreditProjection({ planned_courses: planned, count_in_progress: input.count_in_progress !== false, coop_terms: coopTerms }, ctx);
        if ('error' in result) return fail(String(result.error));
        return { ok: true, result: { ...result, escalations }, summary, escalations };
      }
      case 'check_course_prerequisites': {
        if (typeof input.target_course !== 'string') return fail('target_course is required.');
        const listed = Array.isArray(input.completed_and_in_progress_courses)
          ? input.completed_and_in_progress_courses.filter((c): c is string => typeof c === 'string')
          : undefined;
        const { result, summary } = checkCoursePrerequisites(
          { target_course: input.target_course, completed_and_in_progress_courses: listed, planned_term: typeof input.planned_term === 'string' ? input.planned_term : undefined },
          ctx,
        );
        return { ok: true, result, summary, escalations: [] };
      }
      case 'lookup_nu_policy': {
        if (typeof input.query !== 'string' || !input.query.trim()) return fail('query is required.');
        const found = lookupNuPolicy(input.query, 3);
        const result = {
          query: found.query,
          matches: found.matches.map((m) => ({ id: m.id, title: m.title, summary: m.summary, rules: m.rules, citation: m.citation, basis: m.basis, ...(m.caveat ? { caveat: m.caveat } : {}) })),
          other_topics: found.otherTopics,
        };
        return { ok: true, result, summary: found.matches.length ? found.matches.map((m) => m.title).join('; ').slice(0, 80) : 'No matching policy', escalations: [] };
      }
      default:
        return fail(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return fail(`Tool failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
