/**
 * calculate_credit_projection: every credit figure in a what-if comes from here, never from the model.
 * Inputs are planned courses by term; outputs are projected totals against the audit's requirement,
 * per-term loads with policy flags, prerequisite sequencing across the plan, which open requirements
 * each course could satisfy, and a graduation check against the target term.
 */
import type { AuditTerm } from '@/shared/types/audit';
import type { EscalationFlag } from '@/shared/types/chat';
import { normalizeCourseCode } from '@/shared/academic/courses';
import { patternMatches } from '@/shared/academic/patterns';
import { compareTerms, isHalfTerm, parseTerm, termForDate, termsBetween } from '@/shared/academic/terms';
import type { PrereqRecord } from '@/shared/catalog/prereq-expr';
import { formatSh, prettyTitle } from '@/shared/format';
import { CREDIT_RULES } from '@/shared/policy/nu-curriculum';
import { makeFlag } from '@/shared/escalations';
import { evaluateCoursePrerequisites } from '@/features/degree-audit/tools/prerequisites';
import { auditPrereqRecords, collectOpenItems, coopTermsFor, targetGraduationTerm } from '@/features/degree-audit/tools/records';
import type { ToolContext } from '@/shared/tools/tool-context';

/** A summer half-term's standard load is half the 16 SH semester; above 9 SH (two courses plus a lab) is flagged. */
const HALF_TERM_STANDARD_SH = 8;
const HALF_TERM_REVIEW_ABOVE_SH = 9;

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface PlannedCourseInput {
  course: string;
  term: string;
  credits?: number;
}

export interface ProjectionInput {
  planned_courses: PlannedCourseInput[];
  count_in_progress?: boolean;
  coop_terms?: string[];
}

interface Row {
  course: string;
  code: string | null;
  title: string | null;
  term: string;
  termObj: AuditTerm | null;
  credits: number;
  credit_source: string;
  counted_credits: number;
  prerequisites: { status: string; missing: string[]; notes: string[] } | null;
  could_satisfy: Array<{ id: string; requirement: string; cite: string }>;
  nupath_attributes: string[] | null;
  issues: string[];
}

export function calculateCreditProjection(input: ProjectionInput, ctx: ToolContext): { result: Record<string, unknown>; escalations: EscalationFlag[]; summary: string } {
  const audit = ctx.audit;
  if (!audit) return { result: { error: 'No degree audit is attached.' }, escalations: [], summary: 'No audit attached' };
  const { credits } = audit;
  const countIp = input.count_in_progress !== false;
  const coop = input.coop_terms?.length
    ? input.coop_terms.map((t) => parseTerm(t)).filter((t): t is AuditTerm => t !== null && t.year !== null)
    : coopTermsFor(audit, ctx.context);
  const coopLabels = new Set(coop.map((t) => t.label));
  const current = termForDate(ctx.now);
  const target = targetGraduationTerm(audit, ctx.context);
  const auditRecords = auditPrereqRecords(audit);
  const completed = new Map(audit.courses.filter((c) => c.countsTowardEarned).map((c) => [c.courseCode, c]));
  const inProgress = new Map(audit.courses.filter((c) => c.countsTowardInProgress).map((c) => [c.courseCode, c]));
  const open = collectOpenItems(audit.requirements);
  const warnings: string[] = [];
  const assumptions: string[] = [];
  if (countIp && credits.inProgress > 0) assumptions.push(`In-progress and registered courses (${formatSh(credits.inProgress)} SH) are assumed to finish with passing grades.`);
  if (coop.length) assumptions.push(`Co-op terms: ${coop.map((t) => t.label).join(', ')}.`);

  const entries = input.planned_courses.slice(0, 40).map((p) => ({ p, term: parseTerm(p.term), code: normalizeCourseCode(p.course) }));
  const seen = new Set<string>();
  const rows: Row[] = [];

  for (const entry of entries) {
    const { p, term, code } = entry;
    if (!term || term.year === null) {
      rows.push({ course: p.course, code, title: null, term: p.term, termObj: null, credits: 0, credit_source: 'none', counted_credits: 0, prerequisites: null, could_satisfy: [], nupath_attributes: null, issues: ['UNRECOGNIZED_TERM'] });
      warnings.push(`"${p.term}" is not a term this calculator understands (use e.g. "Fall 2027" or "Summer 2 2027"); ${p.course} was not counted.`);
      continue;
    }
    const entryCatalog = code ? ctx.catalog.get(code) : undefined;
    let creditsValue: number;
    let creditSource: string;
    if (typeof p.credits === 'number' && Number.isFinite(p.credits) && p.credits >= 0 && p.credits <= 20) {
      creditsValue = p.credits;
      creditSource = 'stated';
    } else if (entryCatalog && entryCatalog.hoursMin !== null && entryCatalog.hoursMin === entryCatalog.hoursMax) {
      creditsValue = entryCatalog.hoursMin;
      creditSource = 'catalog';
    } else {
      creditsValue = CREDIT_RULES.standardCourseSh;
      creditSource = entryCatalog ? 'assumed_standard_variable_hours' : 'assumed_standard';
      assumptions.push(`${code ?? p.course}: ${creditsValue} SH assumed (standard course; hours not in the loaded catalog data).`);
    }
    const issues: string[] = [];
    let counted = creditsValue;
    if (code && completed.has(code)) {
      const c = completed.get(code)!;
      issues.push('ALREADY_COMPLETED');
      counted = 0;
      warnings.push(`${code} is already completed (${c.grade ?? 'no grade'}, ${c.term?.label ?? 'transfer'}); retaking it normally adds no new credit unless the course is repeatable.`);
    } else if (code && inProgress.has(code)) {
      issues.push('ALREADY_IN_PROGRESS');
      counted = 0;
      warnings.push(`${code} is already in progress (${inProgress.get(code)!.term?.label ?? 'current term'}); its hours are already counted as in progress.`);
    } else if (code && seen.has(code)) {
      issues.push('DUPLICATE_IN_PLAN');
      counted = 0;
    }
    if (code) seen.add(code);
    if (term.sortKey < current.sortKey - 1e-9) {
      issues.push('TERM_IN_PAST');
      warnings.push(`${term.label} has already ended; ${code ?? p.course} in that term can't be planned.`);
    }
    if (target && term.sortKey > target.sortKey + 1e-9) issues.push('AFTER_TARGET_GRADUATION');

    let prerequisites: Row['prerequisites'] = null;
    if (code) {
      const planRecords: PrereqRecord[] = entries
        .filter((o) => o !== entry && o.code && o.term && o.term.year !== null)
        .map((o) => ({ code: o.code as string, grade: null, status: 'planned' as const, termLabel: o.term!.label, sortKey: o.term!.sortKey, source: 'plan' as const }));
      const { snapshot } = evaluateCoursePrerequisites(code, [...auditRecords, ...planRecords], term.sortKey, ctx.catalog);
      prerequisites = { status: snapshot.status, missing: snapshot.missing, notes: snapshot.notes };
      if (snapshot.status === 'NOT_SATISFIED') issues.push('PREREQUISITES_NOT_MET');
    }
    const attrs = entryCatalog?.nupath;
    const couldSatisfy = code
      ? open
          .filter((i) => !i.notFrom.some((n) => patternMatches(n, code) === true) && i.selectFrom.some((s) => patternMatches(s, code, attrs) === true))
          .map((i) => ({ id: i.id, requirement: `${prettyTitle(i.blockTitle)} › ${prettyTitle(i.label)}`, cite: `[§${i.id}]` }))
      : [];
    if (couldSatisfy.filter((m) => m.id.startsWith('R') && open.find((i) => i.id === m.id)?.category === 'CONCENTRATION').length > 1) issues.push('MATCHES_SEVERAL_CONCENTRATIONS');
    rows.push({
      course: code ?? p.course.trim(),
      code,
      title: entryCatalog?.title || null,
      term: term.label,
      termObj: term,
      credits: creditsValue,
      credit_source: creditSource,
      counted_credits: counted,
      prerequisites,
      could_satisfy: couldSatisfy,
      nupath_attributes: attrs && attrs.length ? attrs : null,
      issues,
    });
  }

  const escalations: EscalationFlag[] = [];
  const pushFlag = (f: EscalationFlag) => {
    if (!escalations.some((e) => e.id === f.id)) escalations.push(f);
  };

  const loads = new Map<string, { term: AuditTerm; enrolled: number; counted: number; courses: string[] }>();
  for (const row of rows) {
    if (!row.termObj) continue;
    const l = loads.get(row.termObj.label) ?? { term: row.termObj, enrolled: 0, counted: 0, courses: [] };
    l.enrolled += row.credits;
    l.counted += row.counted_credits;
    l.courses.push(row.course);
    loads.set(row.termObj.label, l);
  }
  const perTerm = [...loads.values()]
    .sort((a, b) => compareTerms(a.term, b.term))
    .map((l) => {
      const flags: string[] = [];
      const enrolled = round2(l.enrolled);
      const isCoop = coopLabels.has(l.term.label);
      const half = isHalfTerm(l.term);
      if (isCoop) {
        if (enrolled > CREDIT_RULES.coopCourseLimitSh) {
          flags.push('COOP_PETITION_REQUIRED');
          pushFlag(makeFlag('COOP', `${l.term.label} is a co-op term and this plan has ${formatSh(enrolled)} SH in it; more than ${CREDIT_RULES.coopCourseLimitSh} SH while on full-time co-op needs a petition approved before the term starts.`, 'TOOL'));
        } else if (enrolled > 0) {
          flags.push('COOP_TERM_WITHIN_4_SH');
        }
      } else if (half) {
        if (enrolled > HALF_TERM_REVIEW_ABOVE_SH) {
          flags.push('ABOVE_HALF_TERM_STANDARD');
          pushFlag(makeFlag('OVERLOAD', `${l.term.label} has ${formatSh(enrolled)} SH; a summer half-term's standard load is ${HALF_TERM_STANDARD_SH} SH.`, 'TOOL'));
        } else if (enrolled > HALF_TERM_STANDARD_SH) {
          flags.push('ABOVE_8_SH_HALF_TERM_STANDARD');
        }
      } else {
        if (enrolled > CREDIT_RULES.overloadReviewThresholdSh) {
          flags.push('OVERLOAD_ADVISOR_SIGNOFF');
          pushFlag(makeFlag('OVERLOAD', `${l.term.label} has ${formatSh(enrolled)} SH, above the ${CREDIT_RULES.overloadReviewThresholdSh} SH review threshold.`, 'TOOL'));
        } else if (enrolled > CREDIT_RULES.standardLoadSh) {
          flags.push('ABOVE_16_SH_STANDARD_OVERLOAD_TUITION_LIKELY');
        }
        if (enrolled > 0 && enrolled < CREDIT_RULES.fullTimeMinimumSh) {
          flags.push('BELOW_FULL_TIME');
          pushFlag(makeFlag('REDUCED_LOAD', `${l.term.label} has ${formatSh(enrolled)} SH, below the ${CREDIT_RULES.fullTimeMinimumSh} SH full-time minimum.`, 'TOOL'));
          if (ctx.context.internationalStudent) {
            pushFlag(makeFlag('INTERNATIONAL', `${l.term.label} would put you below full-time (${formatSh(enrolled)} SH); as an F-1/J-1 student you need OGS approval before reducing your load.`, 'TOOL'));
          }
        }
      }
      return { term: l.term.label, kind: isCoop ? 'co-op' : half ? 'summer half-term' : 'semester', enrolled_sh: enrolled, counted_toward_degree_sh: round2(l.counted), courses: l.courses, flags };
    });

  const plannedCounted = round2(rows.reduce((a, r) => a + r.counted_credits, 0));
  const base = round2(credits.earned + (countIp ? credits.inProgress : 0));
  const projected = round2(base + plannedCounted);
  const remaining = round2(Math.max(0, credits.required - projected));
  const surplus = round2(Math.max(0, projected - credits.required));

  let graduationCheck: Record<string, unknown> | null = null;
  if (target) {
    const byTarget = round2(base + rows.filter((r) => r.termObj && r.termObj.sortKey <= target.sortKey + 1e-9).reduce((a, r) => a + r.counted_credits, 0));
    const shortfall = round2(Math.max(0, credits.required - byTarget));
    const plannedLabels = new Set(perTerm.map((t) => t.term));
    const unplanned = current.sortKey < target.sortKey ? termsBetween(current, target).filter((t) => !coopLabels.has(t.label) && !plannedLabels.has(t.label)).map((t) => t.label) : [];
    graduationCheck = {
      target_term: target.label,
      target_source: ctx.context.targetGraduation ? 'student_context' : 'audit_expected_graduation',
      projected_sh_by_target: byTarget,
      required_sh: credits.required,
      shortfall_sh: shortfall,
      meets_total_hours_by_target: shortfall === 0,
      terms_without_planned_courses: unplanned,
      note: 'Total hours only. Every requirement block must also be complete; see requirement_coverage.',
    };
  }

  const coverage = open
    .filter((i) => i.needs?.courses != null || rows.some((r) => r.could_satisfy.some((m) => m.id === i.id)))
    .map((i) => {
      const matched = [...new Set(rows.filter((r) => r.counted_credits > 0 && r.could_satisfy.some((m) => m.id === i.id)).map((r) => r.course))];
      const needed = i.needs?.courses ?? null;
      return {
        id: i.id,
        requirement: `${prettyTitle(i.blockTitle)} › ${prettyTitle(i.label)}`,
        needs_now: i.needs?.text ?? (i.status === 'IN_PROGRESS' ? 'complete once in-progress courses finish' : null),
        planned_matches: matched,
        still_needed_courses_estimate: needed === null ? null : Math.max(0, needed - matched.length),
        cite: `[§${i.id}]`,
      };
    });
  if (rows.some((r) => r.issues.includes('MATCHES_SEVERAL_CONCENTRATIONS'))) {
    warnings.push('Some planned courses appear on more than one concentration list. Each concentration limits double-counting (see the concentration notes), so the estimate above may count a course twice.');
  }

  const openNupath = audit.nupath.filter((n) => n.status === 'REMAINING');
  const nupathCoverage = openNupath.map((n) => ({
    code: n.code,
    planned_courses_with_attribute: rows.filter((r) => r.nupath_attributes?.includes(n.code)).map((r) => r.course),
    cite: n.source ? `[§${n.source.subRequirementId ?? n.source.requirementId}]` : null,
  }));
  const unknownAttributes = rows.filter((r) => r.code && r.nupath_attributes === null).map((r) => r.course);
  if (audit.gpa.meetsMinimum === false && audit.gpa.cumulative !== null) {
    pushFlag(makeFlag('ACADEMIC_STANDING', `Your cumulative GPA (${audit.gpa.cumulative.toFixed(3)}) is below the ${audit.gpa.requiredMinimum.toFixed(3)} minimum; course loads and probation terms need your advisor.`, 'AUDIT'));
  }

  const totalsBlock = audit.requirements.find((b) => b.category === 'TOTAL_HOURS');
  const result: Record<string, unknown> = {
    baseline: {
      required_sh: credits.required,
      earned_sh: credits.earned,
      in_progress_sh: credits.inProgress,
      counted_in_progress: countIp,
      cite: totalsBlock ? `[§${totalsBlock.id}]` : null,
    },
    planned_courses: rows.map(({ termObj, code, ...rest }) => {
      void termObj;
      void code;
      return rest;
    }),
    planned_sh_counted: plannedCounted,
    projected_total_sh: projected,
    remaining_sh_after_plan: remaining,
    surplus_sh: surplus,
    per_term: perTerm,
    graduation_check: graduationCheck,
    requirement_coverage: coverage,
    requirement_coverage_note: 'Estimate only: DARS decides where each course applies, and in-progress courses already count toward the NEEDS figures shown.',
    nupath_coverage: nupathCoverage,
    nupath_attributes_unknown_for: unknownAttributes,
    policy_thresholds: {
      standard_semester_sh: CREDIT_RULES.standardLoadSh,
      overload_review_above_sh: CREDIT_RULES.overloadReviewThresholdSh,
      full_time_minimum_sh: CREDIT_RULES.fullTimeMinimumSh,
      coop_limit_without_petition_sh: CREDIT_RULES.coopCourseLimitSh,
      summer_half_term_standard_sh: HALF_TERM_STANDARD_SH,
    },
    assumptions,
    warnings,
  };
  const short = graduationCheck && (graduationCheck.shortfall_sh as number) > 0 ? `; ${formatSh(graduationCheck.shortfall_sh as number)} SH short for ${graduationCheck.target_term as string}` : '';
  return { result, escalations, summary: `Projected ${formatSh(projected)} of ${formatSh(credits.required)} SH${short}` };
}
