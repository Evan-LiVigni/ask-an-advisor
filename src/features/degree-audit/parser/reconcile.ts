/**
 * Validation: every figure the advisor will rely on is cross-checked against an independent
 * figure from the same audit (summary counters vs. course lines vs. required total).
 */
import type {
  AuditSourceFormat,
  CreditSummary,
  GpaSummary,
  NUpathStatusEntry,
  ParseReport,
  ReconciliationCheck,
  RequirementBlock,
} from '@/shared/types/audit';
import type { DarsParseOutput } from '@/features/degree-audit/parser/dars';

const EPS = 0.005;

function close(a: number, b: number): boolean {
  return Math.abs(a - b) < EPS;
}

function fmt(n: number | null): string {
  return n === null ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function statusConflicts(blocks: readonly RequirementBlock[]): string[] {
  const conflicts: string[] = [];
  for (const b of blocks) {
    const subs = b.subRequirements.filter((s) => !s.alternativeToPrevious && s.status !== 'NOT_APPLICABLE' && s.status !== 'UNKNOWN');
    if (subs.length === 0) continue;
    const anyIncomplete = subs.some((s) => s.status === 'INCOMPLETE');
    const allComplete = subs.every((s) => s.status === 'COMPLETE');
    const hasOr = b.subRequirements.some((s) => s.alternativeToPrevious);
    if (b.status === 'OK' && anyIncomplete && !hasOr) conflicts.push(`${b.id} is OK but has an incomplete part`);
    if (b.status === 'NO' && allComplete && !b.needs) conflicts.push(`${b.id} is NO but every part is complete`);
  }
  return conflicts;
}

export interface ReconcileInput {
  parsed: DarsParseOutput;
  credits: CreditSummary;
  gpa: GpaSummary;
  nupath: NUpathStatusEntry[];
  format: AuditSourceFormat;
  fileName: string | null;
  method: ParseReport['method'];
}

export function reconcileAudit({ parsed, credits, gpa, nupath, format, fileName, method }: ReconcileInput): ParseReport {
  const checks: ReconciliationCheck[] = [];
  const warnings = [...parsed.warnings];
  const { totals } = parsed;

  checks.push({
    id: 'total-hours-block',
    label: 'Total semester hours requirement found',
    expected: 1,
    actual: totals.blockId ? 1 : 0,
    passed: totals.blockId !== null,
    detail: totals.blockId
      ? `Read from requirement ${totals.blockId}.`
      : 'No TOTAL SEMESTER HOURS block was found; totals were computed from course lines.',
  });

  if (totals.requiredFromTitle !== null && totals.earned !== null && totals.needs !== null) {
    const sum = totals.earned + (totals.inProgress ?? 0) + totals.needs;
    checks.push({
      id: 'required-hours',
      label: 'Required hours = earned + in progress + needs',
      expected: totals.requiredFromTitle,
      actual: sum,
      passed: close(sum, totals.requiredFromTitle),
      detail: `${fmt(totals.earned)} + ${fmt(totals.inProgress ?? 0)} + ${fmt(totals.needs)} = ${fmt(sum)}; the audit states ${fmt(totals.requiredFromTitle)} SH.`,
    });
  } else {
    checks.push({ id: 'required-hours', label: 'Required hours = earned + in progress + needs', expected: totals.requiredFromTitle, actual: null, passed: null, detail: 'The audit did not print every figure needed for this check.' });
  }

  if (totals.earned !== null) {
    const ok = close(credits.computed.earned, totals.earned);
    checks.push({
      id: 'earned-vs-courses',
      label: 'Earned hours match the course lines',
      expected: totals.earned,
      actual: credits.computed.earned,
      passed: ok,
      detail: ok
        ? `Course lines with earned credit add up to the audit's ${fmt(totals.earned)} SH.`
        : `Course lines add up to ${fmt(credits.computed.earned)} SH but the audit reports ${fmt(totals.earned)} SH earned. The audit summary is used; some courses may not be listed under a requirement.`,
    });
    if (!ok) warnings.push(`Earned hours on the course lines (${fmt(credits.computed.earned)}) differ from the audit summary (${fmt(totals.earned)}). The summary figure is used.`);
  } else {
    checks.push({ id: 'earned-vs-courses', label: 'Earned hours match the course lines', expected: null, actual: credits.computed.earned, passed: null, detail: 'The audit printed no EARNED figure; the course-line total is used.' });
  }

  if (totals.inProgress !== null) {
    const ok = close(credits.computed.inProgress, totals.inProgress);
    checks.push({
      id: 'in-progress-vs-courses',
      label: 'In-progress hours match the course lines',
      expected: totals.inProgress,
      actual: credits.computed.inProgress,
      passed: ok,
      detail: ok
        ? `In-progress and registered course lines add up to ${fmt(totals.inProgress)} SH.`
        : `In-progress course lines add up to ${fmt(credits.computed.inProgress)} SH but the audit reports ${fmt(totals.inProgress)} SH.`,
    });
  } else {
    checks.push({ id: 'in-progress-vs-courses', label: 'In-progress hours match the course lines', expected: null, actual: credits.computed.inProgress, passed: null, detail: 'The audit printed no IN-PROG figure.' });
  }

  if (credits.auditNeeds !== null) {
    const afterIp = close(credits.auditNeeds, credits.remainingAfterInProgress);
    const excludingIp = close(credits.auditNeeds, credits.remainingExcludingInProgress);
    checks.push({
      id: 'remaining-math',
      label: 'Remaining hours = required − earned − in progress',
      expected: credits.auditNeeds,
      actual: credits.remainingAfterInProgress,
      passed: afterIp || excludingIp,
      detail: afterIp
        ? `${fmt(credits.required)} − ${fmt(credits.earned)} − ${fmt(credits.inProgress)} = ${fmt(credits.remainingAfterInProgress)}, matching the audit's NEEDS.`
        : excludingIp
          ? `The audit's NEEDS (${fmt(credits.auditNeeds)}) excludes in-progress hours; after in-progress courses finish, ${fmt(credits.remainingAfterInProgress)} SH remain.`
          : `Computed ${fmt(credits.remainingAfterInProgress)} SH remaining but the audit's NEEDS is ${fmt(credits.auditNeeds)} SH.`,
    });
  } else {
    checks.push({ id: 'remaining-math', label: 'Remaining hours = required − earned − in progress', expected: null, actual: credits.remainingAfterInProgress, passed: null, detail: 'The audit printed no NEEDS figure for total hours.' });
  }

  const found = nupath.filter((n) => n.status !== 'NOT_FOUND').length;
  checks.push({
    id: 'nupath-coverage',
    label: 'All 13 NUpath attributes found',
    expected: 13,
    actual: found,
    passed: found === 13,
    detail: found === 13 ? 'Every NUpath code has a status on the audit.' : `${13 - found} NUpath code(s) did not appear on the audit: ${nupath.filter((n) => n.status === 'NOT_FOUND').map((n) => n.code).join(', ')}.`,
  });

  const conflicts = statusConflicts(parsed.requirements);
  checks.push({
    id: 'status-consistency',
    label: 'Requirement codes agree with their sub-requirements',
    expected: 0,
    actual: conflicts.length,
    passed: conflicts.length === 0,
    detail: conflicts.length ? conflicts.slice(0, 3).join('; ') : 'Every OK block has only complete parts, and every NO block has an incomplete part or a NEEDS line.',
  });

  checks.push({
    id: 'gpa-found',
    label: 'Cumulative GPA found',
    expected: null,
    actual: gpa.cumulative,
    passed: gpa.cumulative !== null,
    detail: gpa.cumulative !== null ? `Cumulative GPA ${gpa.cumulative.toFixed(3)} (minimum ${gpa.requiredMinimum.toFixed(3)}).` : 'No cumulative GPA line was found.',
  });

  const rt = parsed.courses.filter((c) => c.grade === 'RT');
  if (rt.length) {
    warnings.push(
      `${rt.length} course(s) show RT (transfer credit awaiting a final transcript): ${rt.map((c) => c.courseCode).join(', ')}. RT courses don't count toward graduation until the Registrar receives a final transcript with a valid grade.`,
    );
  }
  if (credits.requiredSource === 'DEFAULT') {
    warnings.push('The total-hours requirement was not found, so the 128 SH universitywide minimum was assumed. Your program may require more; check the audit.');
  }

  const failed = checks.filter((c) => c.passed === false).length;
  const strong = totals.blockId !== null && parsed.stats.requirementBlocks >= 4 && parsed.stats.uniqueCourses >= 6;
  let confidence: ParseReport['confidence'];
  if (strong && failed === 0 && parsed.stats.unrecognizedLines === 0) confidence = 'HIGH';
  else if (totals.blockId !== null || (parsed.stats.requirementBlocks >= 3 && parsed.stats.uniqueCourses >= 3)) confidence = failed > 2 ? 'LOW' : 'MEDIUM';
  else confidence = 'LOW';

  return {
    sourceFormat: format,
    method,
    fileName,
    confidence,
    warnings,
    checks,
    stats: parsed.stats,
    parsedAt: new Date().toISOString(),
  };
}
