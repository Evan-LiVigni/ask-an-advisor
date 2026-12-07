/** Validation for the self-reported planning context. Safe in the browser and on the server. */
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import { normalizeTermLabel, termForGraduation } from '@/shared/academic/terms';
import { sanitizeHuskyPlan } from '@/shared/schedule/husky-plan';

const term = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? normalizeTermLabel(v.trim()).slice(0, 40) : null);

export function sanitizeStudentContext(input: unknown, audit: ParsedDegreeAudit | null): StudentContext {
  const obj = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const rawCoop = Array.isArray(obj.coopTerms) ? obj.coopTerms : typeof obj.coopTerms === 'string' ? obj.coopTerms.split(/[,;]/) : [];
  const coopTerms = [...new Set(rawCoop.map(term).filter((t): t is string => t !== null))].slice(0, 8);
  let targetGraduation = term(obj.targetGraduation);
  if (!targetGraduation && audit?.header.expectedGraduation) {
    const g = audit.header.expectedGraduation;
    targetGraduation = termForGraduation(g.month, g.year)?.label ?? null;
  }
  return {
    planningTerm: term(obj.planningTerm),
    coopTerms,
    targetGraduation,
    internationalStudent: obj.internationalStudent === true,
    notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim().slice(0, 500) : null,
    huskyPlan: sanitizeHuskyPlan(obj.huskyPlan),
  };
}
