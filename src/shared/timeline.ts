/** Term-by-term ribbon data for the dashboard: completed terms, current term, co-ops, Husky Plan terms, open future terms. */
import type { AuditTerm, CourseStatus, ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import { compareTerms, isHalfTerm, parseTerm, termForDate, termForGraduation, termsBetween } from '@/shared/academic/terms';
import { activePlan } from '@/shared/schedule/husky-plan';

export type TimelineKind = 'transfer' | 'complete' | 'current' | 'registered' | 'coop' | 'planned' | 'open';

export interface TimelineTerm {
  label: string;
  season: string;
  year: number | null;
  kind: TimelineKind;
  credits: number;
  /** PLANNED: picked in the Class openings tab (the Husky Plan), not registered. */
  courses: Array<{ code: string; grade: string | null; status: CourseStatus | 'PLANNED' }>;
  isHalf: boolean;
  isTarget: boolean;
  sortKey: number;
}

const SHOWN: ReadonlySet<CourseStatus> = new Set(['COMPLETED', 'TRANSFER', 'IN_PROGRESS', 'PENDING_GRADE']);

export function buildTimeline(audit: ParsedDegreeAudit, context: StudentContext, now: Date): TimelineTerm[] {
  const current = termForDate(now);
  const coopLabels = new Set(context.coopTerms.map((t) => parseTerm(t)?.label).filter((l): l is string => Boolean(l)));
  const grad = audit.header.expectedGraduation;
  const target = (context.targetGraduation ? parseTerm(context.targetGraduation) : null) ?? termForGraduation(grad?.month ?? null, grad?.year ?? null);
  const map = new Map<string, { term: AuditTerm; courses: TimelineTerm['courses']; credits: number }>();

  for (const c of audit.courses) {
    if (!SHOWN.has(c.status)) continue;
    const term = c.term && c.term.year !== null ? c.term : parseTerm('TR')!;
    const entry = map.get(term.label) ?? { term, courses: [], credits: 0 };
    entry.courses.push({ code: c.courseCode, grade: c.grade, status: c.status });
    if (c.countsTowardEarned || c.countsTowardInProgress) entry.credits += c.credits;
    map.set(term.label, entry);
  }
  // Open terms are filled in after the last term on the audit (planned terms don't move that point).
  const onAudit = [...map.values()].map((e) => e.term).filter((t) => t.year !== null).sort(compareTerms);
  for (const planned of activePlan(context.huskyPlan, audit)) {
    const t = parseTerm(planned.term);
    if (!t || t.year === null) continue;
    const entry = map.get(t.label) ?? { term: t, courses: [], credits: 0 };
    for (const s of planned.sections) {
      if (entry.courses.some((c) => c.code === s.course)) continue;
      entry.courses.push({ code: s.course, grade: null, status: 'PLANNED' });
      entry.credits += s.credits;
    }
    map.set(t.label, entry);
  }
  for (const label of coopLabels) {
    const t = parseTerm(label);
    if (t && !map.has(t.label)) map.set(t.label, { term: t, courses: [], credits: 0 });
  }
  const last = onAudit.length ? onAudit[onAudit.length - 1] : current;
  const start = compareTerms(last, current) > 0 ? last : current;
  if (target && target.sortKey > start.sortKey) {
    for (const t of termsBetween(start, target)) if (!map.has(t.label)) map.set(t.label, { term: t, courses: [], credits: 0 });
  }

  return [...map.values()]
    .sort((a, b) => compareTerms(a.term, b.term))
    .map(({ term, courses, credits }) => {
      const allCoop = courses.length > 0 && courses.every((c) => c.code.startsWith('COOP '));
      let kind: TimelineKind;
      if (term.season === 'TRANSFER') kind = 'transfer';
      else if (coopLabels.has(term.label) || allCoop) kind = 'coop';
      else if (courses.some((c) => c.status === 'IN_PROGRESS')) kind = term.sortKey <= current.sortKey + 1e-9 ? 'current' : 'registered';
      else if (courses.length && courses.every((c) => c.status === 'PLANNED')) kind = 'planned';
      else if (courses.length) kind = 'complete';
      else kind = 'open';
      return {
        label: term.label,
        season: term.season === 'TRANSFER' ? 'Transfer' : term.label.replace(/\s\d{4}$/, ''),
        year: term.year,
        kind,
        credits: Math.round(credits * 100) / 100,
        courses: courses.filter((c) => !c.code.startsWith('COOP ')),
        isHalf: isHalfTerm(term),
        isTarget: Boolean(target && target.label === term.label),
        sortKey: term.sortKey,
      };
    });
}
