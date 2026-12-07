/** Change-of-major tools (item 4). The chat picks this list up automatically (src/features/chat/tool-registry.ts). */
import { makeFlag } from '@/shared/escalations';
import type { AdvisorTool } from '@/shared/tools/types';
import { comparePrograms, comparisonToolView, MIN_RECORD_MATCH } from '@/features/change-major/compare';
import { getWhatIf } from '@/features/change-major/what-if-store';
import { WHAT_IF_STEPS } from '@/features/change-major/what-if-steps';

const APPROVAL_REASON = "A change of major is approved by the major you'd move into. This comparison is an estimate from your audits, not a decision.";

export const changeMajorTools: AdvisorTool[] = [
  {
    label: 'Comparing programs',
    personal: true,
    definition: {
      name: 'compare_programs',
      description:
        "Compares the student's current degree audit with the what-if audit they uploaded in the Change of major tool (myPAWS \"Select a Different Program\"). " +
        'Returns which completed and in-progress courses still count toward the new program, which would drop to general electives, what the new program still needs ' +
        '(with course options), which current requirements the student would leave behind, and an estimate of extra semester hours and semesters. ' +
        'Call it for any question about changing or switching majors, a what-if audit, or how courses would transfer between programs. ' +
        'If no what-if audit is loaded it returns the steps to get one. Quote its numbers; do not do this arithmetic yourself.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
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
              'No what-if audit is loaded, so programs cannot be compared yet. Tell the student how to run one and to upload it in the Change of major tool (left side of the page). Do not guess the other program\'s requirements.',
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
        result: { what_if_loaded: true, file: entry.fileName, ...comparisonToolView(comparison) },
        summary: `${comparison.current.program} → ${comparison.whatIf.program}: ${change}`,
        escalations: [flag],
      };
    },
  },
];
