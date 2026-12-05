/** Shared views over a parsed audit used by several tools. */
import type { AuditTerm, CoursePattern, NeedsSummary, NUpathCode, ParsedDegreeAudit, RequirementBlock, RequirementCategory, StudentContext } from '@/shared/types/audit';
import { compareTerms, parseTerm, termForGraduation } from '@/shared/academic/terms';
import type { PrereqRecord } from '@/shared/catalog/prereq-expr';

/** Audit attempts as prerequisite evidence. Failed and withdrawn attempts are kept so a low grade is reported, not ignored. */
export function auditPrereqRecords(audit: ParsedDegreeAudit | null): PrereqRecord[] {
  if (!audit) return [];
  const out: PrereqRecord[] = [];
  for (const c of audit.courses) {
    const base = { code: c.courseCode, grade: c.grade, termLabel: c.term?.label ?? null, sortKey: c.term?.sortKey ?? null, source: 'audit' as const };
    if (c.status === 'IN_PROGRESS') out.push({ ...base, status: 'in_progress' });
    else if (c.status === 'COMPLETED' || c.status === 'TRANSFER' || c.status === 'FAILED' || c.status === 'WITHDRAWN') out.push({ ...base, status: 'completed' });
  }
  return out;
}

/** Co-op terms: the student's stated terms plus any term with a registered or completed COOP course. */
export function coopTermsFor(audit: ParsedDegreeAudit | null, context: StudentContext): AuditTerm[] {
  const terms = new Map<string, AuditTerm>();
  for (const label of context.coopTerms) {
    const t = parseTerm(label);
    if (t && t.year !== null) terms.set(t.label, t);
  }
  for (const c of audit?.courses ?? []) if (c.subject === 'COOP' && c.term && c.term.year !== null) terms.set(c.term.label, c.term);
  return [...terms.values()].sort(compareTerms);
}

export function targetGraduationTerm(audit: ParsedDegreeAudit | null, context: StudentContext): AuditTerm | null {
  const stated = context.targetGraduation ? parseTerm(context.targetGraduation) : null;
  if (stated && stated.year !== null) return stated;
  const g = audit?.header.expectedGraduation;
  return g ? termForGraduation(g.month, g.year) : null;
}

export interface OpenItem {
  id: string;
  blockId: string;
  blockTitle: string;
  category: RequirementCategory;
  label: string;
  status: string;
  needs: NeedsSummary | null;
  selectFrom: CoursePattern[];
  notFrom: CoursePattern[];
  courseKeys: string[];
  nupath: NUpathCode | null;
  notes: string[];
  alternativeToPrevious: boolean;
}

/** Every unfinished sub-requirement (or childless block) in the given blocks, in audit order. */
export function collectOpenItems(blocks: readonly RequirementBlock[]): OpenItem[] {
  const out: OpenItem[] = [];
  for (const block of blocks) {
    if (block.status === 'OK' || block.status === 'NA' || block.status === 'OPT') continue;
    if (block.subRequirements.length === 0) {
      out.push({
        id: block.id, blockId: block.id, blockTitle: block.title, category: block.category, label: block.title, status: block.status,
        needs: block.needs, selectFrom: block.selectFrom, notFrom: block.notFrom, courseKeys: block.courseKeys, nupath: null, notes: block.notes, alternativeToPrevious: block.alternativeToPrevious,
      });
      continue;
    }
    for (const s of block.subRequirements) {
      if (s.status === 'COMPLETE' || s.status === 'NOT_APPLICABLE') continue;
      out.push({
        id: s.id, blockId: block.id, blockTitle: block.title, category: block.category, label: s.label, status: s.status,
        needs: s.needs, selectFrom: s.selectFrom, notFrom: s.notFrom, courseKeys: s.courseKeys, nupath: s.nupathCode, notes: [...block.notes, ...s.notes], alternativeToPrevious: s.alternativeToPrevious,
      });
    }
  }
  return out;
}
