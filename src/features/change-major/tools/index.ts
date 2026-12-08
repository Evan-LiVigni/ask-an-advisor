/** Change-of-major tools (item 4). The chat picks this list up automatically (src/features/chat/tool-registry.ts). */
import { makeFlag } from '@/shared/escalations';
import { prettyTitle } from '@/shared/format';
import type { AdvisorTool } from '@/shared/tools/types';
import { comparePrograms, comparisonToolView, MIN_RECORD_MATCH } from '@/features/change-major/compare';
import { getWhatIf } from '@/features/change-major/what-if-store';
import { catalogSourceOf } from '@/features/change-major/catalog/estimate';
import { WHAT_IF_STEPS } from '@/features/change-major/what-if-steps';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The audit's expected graduation, and where it lands after N more fall/spring semesters
 * (May → December → May), so the chat never works out dates itself.
 */
export function graduationView(expected: { month: number | null; year: number | null } | null | undefined, extraSemesters: number): Record<string, unknown> | null {
  if (!expected?.month || !expected.year) return null;
  let { month, year } = expected;
  const now = `${MONTHS[month - 1]} ${year}`;
  for (let i = 0; i < extraSemesters; i += 1) {
    if (month <= 8) month = 12;
    else {
      month = 5;
      year += 1;
    }
  }
  return {
    expected_now: now,
    ...(extraSemesters > 0
      ? { if_it_takes_the_extra_semesters: `${MONTHS[month - 1]} ${year}`, could_stay_the_same_if: 'the extra courses fit into terms already planned, such as a summer term or a heavier semester' }
      : { if_you_switch: now }),
  };
}

/** The headline a small model can quote as is: "About 4 SH more (1 more course): …". */
function oneLine(impact: { extraSh: number; extraCourses: number; extraSemesters: number; direction: string }, graduation: Record<string, unknown> | null): string {
  const when = graduation?.if_it_takes_the_extra_semesters
    ? ` Graduation moves from ${graduation.expected_now} to about ${graduation.if_it_takes_the_extra_semesters} if it takes ${impact.extraSemesters === 1 ? 'an extra semester' : `${impact.extraSemesters} extra semesters`}, or stays ${graduation.expected_now} if the extra ${impact.extraCourses === 1 ? 'course fits' : 'courses fit'} into terms already planned.`
    : graduation?.expected_now
      ? ` Graduation can stay ${graduation.expected_now}.`
      : '';
  if (impact.direction === 'LONGER') return `About ${impact.extraSh} SH more (${impact.extraCourses} more ${impact.extraCourses === 1 ? 'course' : 'courses'}).${when}`;
  if (impact.direction === 'SHORTER') return `About ${-impact.extraSh} SH less than staying in the current program.${when}`;
  return `No extra semester hours.${when}`;
}

const APPROVAL_REASON = "A change of major is approved by the major you'd move into. This comparison is an estimate from your audits, not a decision.";

export const changeMajorTools: AdvisorTool[] = [
  {
    label: 'Comparing programs',
    personal: true,
    definition: {
      name: 'compare_programs',
      description:
        "Compares the student's current degree audit with the what-if audit they loaded in the Change of major tool: an uploaded myPAWS what-if audit (\"Select a Different Program\"), " +
        "or an estimate built from the online catalog after they typed a major's name there. " +
        'Returns which completed and in-progress courses still count toward the new program, which would drop to general electives, what the new program still needs ' +
        '(with course options), which current requirements the student would leave behind, and an estimate of extra semester hours and semesters. ' +
        'Call it for any question about changing or switching majors, a what-if audit, or how courses would transfer between programs. ' +
        'If no what-if audit is loaded it returns the steps to get one. Quote its numbers; do not do this arithmetic yourself.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
    },
    autoRun(question, ctx) {
      const entry = ctx.audit ? getWhatIf(ctx.audit) : null;
      if (!entry) return null;
      // "Economics" from "ECONOMICS, BS": naming the program counts as asking about the switch.
      const name = prettyTitle(entry.audit.header.degree ?? entry.audit.header.majors[0] ?? '').split(',')[0].trim().toLowerCase();
      const aboutSwitch = /\b(?:switch\w*|chang\w*\s+(?:my\s+)?majors?|new major|what[- ]if|if i (?:switched|changed|moved))\b/i.test(question);
      return aboutSwitch || (name.length >= 4 && question.toLowerCase().includes(name)) ? {} : null;
    },
    turnNote(ctx) {
      const entry = ctx.audit ? getWhatIf(ctx.audit) : null;
      if (!entry) return null;
      const program = entry.audit.header.degree ?? entry.audit.header.majors[0] ?? 'another program';
      const kind = catalogSourceOf(entry.audit) ? 'a catalog estimate (not a what-if audit)' : 'a what-if audit';
      return `The student has ${kind} loaded for ${prettyTitle(program)}. For any question about switching to it, use compare_programs: start from its in_one_line and quote its numbers as given; don't ask them to upload one.`;
    },
    run(_input, ctx) {
      if (!ctx.audit) {
        return { ok: false, result: { error: 'No current degree audit is attached.' }, summary: 'No current audit', escalations: [] };
      }
      const flag = makeFlag('CHANGE_OF_MAJOR', APPROVAL_REASON, 'TOOL');
      const entry = getWhatIf(ctx.audit);
      if (!entry) {
        return {
          ok: true,
          result: {
            what_if_loaded: false,
            message:
              'No what-if audit is loaded, so programs cannot be compared yet. Tell the student they can type the major\'s name in the Change of major tool (left side of the page) for a quick estimate from the online catalog, or run a what-if audit and upload it there for the exact answer. Do not guess the other program\'s requirements.',
            how_to_get_a_what_if_audit: WHAT_IF_STEPS,
          },
          summary: 'No what-if audit uploaded yet',
          escalations: [flag],
        };
      }
      const comparison = comparePrograms(ctx.audit, entry.audit);
      if (comparison.recordMatch.ratio < MIN_RECORD_MATCH) {
        return {
          ok: false,
          result: { error: "The what-if audit doesn't list the same courses as the current audit, so it can't be compared. Ask the student to run both from their own Student Hub." },
          summary: "What-if audit doesn't match this record",
          escalations: [flag],
        };
      }
      const { extraSh, direction } = comparison.impact;
      const change = direction === 'LONGER' ? `about ${extraSh} SH more` : direction === 'SHORTER' ? `about ${-extraSh} SH less` : 'no extra SH';
      return {
        ok: true,
        result: {
          what_if_loaded: true,
          file: entry.fileName,
          ...comparisonToolView(comparison),
          graduation: graduationView(ctx.audit.header.expectedGraduation, comparison.impact.extraSemesters),
          in_one_line: oneLine(comparison.impact, graduationView(ctx.audit.header.expectedGraduation, comparison.impact.extraSemesters)),
          note: 'This comparison comes from the student\'s own audits, not a web page: cite their current audit with [§ID] where it helps, never [src:N]. Quote graduation dates from graduation; do not work out dates yourself.',
        },
        summary: `${comparison.current.program} → ${comparison.whatIf.program}: ${change}`,
        escalations: [flag],
      };
    },
  },
];
