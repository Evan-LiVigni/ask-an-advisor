/**
 * Post-answer verification. Every course code, credit figure, [§ID] audit citation and [src:N] web
 * page citation in the advisor's reply is checked against the audit, the loaded catalog, this turn's
 * tool results (web page passages included), and the student's own words. Anything that can't be
 * traced is shown to the student as unverified.
 */
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { AnswerVerification, WebSource } from '@/shared/types/chat';
import { citedSourceNumbers } from '@/features/chat/citations';
import { findCourseCodes } from '@/shared/academic/courses';
import { exactCodes } from '@/shared/academic/patterns';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import { CREDIT_RULES } from '@/shared/policy/nu-curriculum';
import { activePlan, plannedCredits, termCredits } from '@/shared/schedule/husky-plan';

const FIGURE_RE = /(\d{1,3}(?:\.\d{1,2})?)\s*(?:SH\b|S\.H\.|semester[- ]hours?\b|credit[- ]hours?\b|credits?\b)/gi;
const CITE_RE = /\[§\s*([A-Za-z0-9.]+)\]/g;

const normalizeNumber = (raw: string): string => {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : raw;
};

function collectNumbers(value: unknown, out: Set<string>): void {
  for (const m of JSON.stringify(value ?? null).match(/\d+(?:\.\d+)?/g) ?? []) out.add(normalizeNumber(m));
}

export interface VerificationSources {
  audit: ParsedDegreeAudit | null;
  catalog: CourseCatalog;
  toolResults: readonly unknown[];
  userText: string;
  /** Web pages the website search returned this turn. */
  webSources?: readonly WebSource[];
  /** Planning details; its Husky Plan courses and hours are things the student picked, so they count as known. */
  studentContext?: StudentContext | null;
}

export function verifyAnswer(answer: string, sources: VerificationSources): AnswerVerification {
  const { audit } = sources;
  const knownCodes = new Set<string>(sources.catalog.codes());
  if (audit) {
    for (const c of audit.courses) knownCodes.add(c.courseCode);
    for (const b of audit.requirements) {
      for (const code of [...exactCodes(b.selectFrom), ...exactCodes(b.notFrom)]) knownCodes.add(code);
      for (const s of b.subRequirements) for (const code of [...exactCodes(s.selectFrom), ...exactCodes(s.notFrom)]) knownCodes.add(code);
    }
  }
  for (const r of sources.toolResults) for (const code of findCourseCodes(JSON.stringify(r))) knownCodes.add(code);
  for (const code of findCourseCodes(sources.userText.toUpperCase())) knownCodes.add(code);
  const plan = activePlan(sources.studentContext?.huskyPlan, audit);
  for (const t of plan) for (const s of t.sections) knownCodes.add(s.course);
  const mentioned = findCourseCodes(answer);

  const knownNumbers = new Set<string>(['0', '1', '2', '3', '4', '8', '9']);
  if (audit) {
    collectNumbers(audit.credits, knownNumbers);
    collectNumbers(audit.courses.map((c) => c.credits), knownNumbers);
    collectNumbers(
      audit.requirements.map((b) => [b.requiredHours, b.earnedHours, b.inProgressHours, b.needs, b.subRequirements.map((s) => [s.earnedHours, s.inProgressHours, s.needs])]),
      knownNumbers,
    );
  }
  collectNumbers(sources.toolResults, knownNumbers);
  collectNumbers(sources.userText, knownNumbers);
  if (plan.length) {
    const planned = plannedCredits(plan);
    collectNumbers([plan.map((t) => [termCredits(t), t.sections.map((s) => s.credits)]), planned], knownNumbers);
    if (audit) collectNumbers([audit.credits.earned + audit.credits.inProgress + planned, Math.max(0, audit.credits.required - audit.credits.earned - audit.credits.inProgress - planned)], knownNumbers);
  }
  collectNumbers(Object.values(CREDIT_RULES), knownNumbers);
  const figures = [...answer.matchAll(FIGURE_RE)].map((m) => m[1]);

  const validIds = new Set<string>(audit ? audit.requirements.flatMap((b) => [b.id, ...b.subRequirements.map((s) => s.id)]) : []);
  const cites = [...answer.matchAll(CITE_RE)].map((m) => m[1]);
  const pageCites = citedSourceNumbers(answer);
  const returned = new Set((sources.webSources ?? []).map((s) => s.n));

  return {
    courseCodes: { checked: mentioned.length, unverified: mentioned.filter((c) => !knownCodes.has(c)) },
    creditFigures: { checked: figures.length, unverified: [...new Set(figures.filter((f) => !knownNumbers.has(normalizeNumber(f))))].map((f) => `${f} SH`) },
    citations: { count: cites.length, invalid: [...new Set(cites.filter((c) => !validIds.has(c)))] },
    sources: { count: pageCites.length, invalid: pageCites.filter((n) => !returned.has(n)).map(String) },
    hasNextSteps: /#{2,4}\s*next steps|\*\*next steps\*\*/i.test(answer),
  };
}
