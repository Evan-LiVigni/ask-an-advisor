/** Suggested opening questions, built from what is actually open on the audit. */
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import { compareTerms, parseTerm, termForGraduation } from '@/shared/academic/terms';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import { prettyTitle } from '@/shared/format';

const GENERAL = [
  'How do NUpath requirements double-count?',
  'How many credits can I take while on co-op?',
  'What happens if my GPA drops below 2.0?',
  'How does AP or transfer credit count at Northeastern?',
];

export function suggestPrompts(audit: ParsedDegreeAudit | null, context: StudentContext | null, catalog?: CourseCatalog, now = new Date()): string[] {
  if (!audit) return GENERAL;
  const out = ['How many credits do I have left?'];
  out.push(context?.planningTerm ? `What should I take in ${context.planningTerm}?` : 'What should I take next semester?');
  if (audit.nupath.some((n) => n.status === 'REMAINING')) out.push('Which NUpath requirements am I still missing, and can one class cover two?');

  const grad = audit.header.expectedGraduation;
  const target = context?.targetGraduation ?? termForGraduation(grad?.month ?? null, grad?.year ?? null)?.label ?? null;
  const openConcentration = audit.requirements.find((b) => b.category === 'CONCENTRATION' && b.status !== 'OK');
  if (openConcentration) {
    const name = prettyTitle(openConcentration.title.replace(/\s*CONCENTRATION\s*/i, ' ').trim());
    out.push(`Can I finish the ${name} concentration by ${target ?? 'graduation'}?`);
  }
  if (catalog) {
    const taken = new Set(audit.courses.filter((c) => c.countsTowardEarned || c.countsTowardInProgress).map((c) => c.courseCode));
    const candidate = audit.requirements
      .filter((b) => b.category === 'CONCENTRATION' && b.status !== 'OK')
      .flatMap((b) => b.subRequirements.filter((s) => s.status === 'INCOMPLETE'))
      .flatMap((s) => s.selectFrom.filter((p) => p.kind === 'EXACT').map((p) => `${p.subject} ${p.number}`))
      .find((code) => !taken.has(code) && catalog.get(code)?.prereqTree);
    if (candidate) out.push(`Am I eligible for ${candidate}?`);
  }
  const coop = (context?.coopTerms ?? []).map((t) => parseTerm(t)).filter((t) => t && t.year !== null && t.sortKey > now.getFullYear() + now.getMonth() / 12 - 0.2);
  if (coop.length) out.push(`Can I take a class during my ${coop.sort(compareTerms)[0]!.label} co-op?`);
  if (target) out.push(`Can I still graduate by ${target} if I skip a summer term?`);
  return out.slice(0, 6);
}
