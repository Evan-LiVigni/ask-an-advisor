/**
 * The Husky Plan: schedules the student picked in the Class openings tab, one per term.
 * Validation (the plan arrives from the browser with the rest of the planning details) and the
 * summaries the Degree audit tab draws. Pure: safe in the browser, on the server and in tests.
 */
import { normalizeCourseCode } from '@/shared/academic/courses';
import { parseTerm } from '@/shared/academic/terms';
import type { NUpathCode, ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { MeetingTime, PlannedSection, PlannedTerm, RequirementFill, Weekday } from '@/shared/types/plan';

export const MAX_PLANNED_TERMS = 8;
const MAX_SECTIONS_PER_TERM = 10;
const NUPATH_CODES: ReadonlySet<string> = new Set(['ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER', 'WF', 'WD', 'WI', 'EX', 'CE']);

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

function readMeeting(raw: unknown): MeetingTime | null {
  const o = obj(raw);
  const days = [...new Set(list(o.days, 7).filter((d): d is Weekday => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort((a, b) => a - b);
  const start = num(o.start, 0, 24 * 60);
  const end = num(o.end, 0, 24 * 60);
  const timed = start !== null && end !== null && end > start;
  return { days: timed ? days : [], start: timed ? start : null, end: timed ? end : null, where: str(o.where, 80) };
}

function readFill(raw: unknown): RequirementFill | null {
  const o = obj(raw);
  const id = str(o.id, 16);
  return id ? { id, requirement: str(o.requirement, 160) ?? id } : null;
}

function readSection(raw: unknown): PlannedSection | null {
  const o = obj(raw);
  const course = normalizeCourseCode(str(o.course, 20));
  const crn = str(o.crn, 8);
  if (!course || !crn || !/^\d{4,6}$/.test(crn)) return null;
  return {
    course,
    title: str(o.title, 120),
    crn,
    credits: num(o.credits, 0, 12) ?? 4,
    meetings: list(o.meetings, 6).map(readMeeting).filter((m): m is MeetingTime => m !== null),
    instructor: str(o.instructor, 80),
    campus: str(o.campus, 40),
    seatsWhenChosen: num(o.seatsWhenChosen, -999, 9999),
    waitlisted: o.waitlisted === true,
    countsToward: list(o.countsToward, 8).map(readFill).filter((f): f is RequirementFill => f !== null),
    nupath: list(o.nupath, 13).filter((c): c is NUpathCode => typeof c === 'string' && NUPATH_CODES.has(c)),
    ...(o.checkPrerequisites === true ? { checkPrerequisites: true } : {}),
  };
}

function readTerm(raw: unknown): PlannedTerm | null {
  const o = obj(raw);
  const term = parseTerm(str(o.term, 40));
  const termCode = str(o.termCode, 8);
  if (!term || term.year === null || !termCode || !/^\d{6}$/.test(termCode)) return null;
  const seen = new Set<string>();
  const sections = list(o.sections, MAX_SECTIONS_PER_TERM)
    .map(readSection)
    .filter((s): s is PlannedSection => s !== null && !seen.has(s.crn) && Boolean(seen.add(s.crn)));
  if (!sections.length) return null;
  const chosenAt = str(o.chosenAt, 40);
  return {
    term: term.label,
    termCode,
    optionLabel: str(o.optionLabel, 80) ?? 'Picked schedule',
    chosenAt: chosenAt && !Number.isNaN(Date.parse(chosenAt)) ? chosenAt : new Date(0).toISOString(),
    sections,
  };
}

/** Checks a Husky Plan that came from the browser. One entry per term, earliest term first. */
export function sanitizeHuskyPlan(raw: unknown): PlannedTerm[] {
  const byTerm = new Map<string, PlannedTerm>();
  for (const t of list(raw, MAX_PLANNED_TERMS * 2)) {
    const term = readTerm(t);
    if (term) byTerm.set(term.term, term); // a later entry for the same term replaces the earlier one
  }
  return sortPlan([...byTerm.values()]).slice(0, MAX_PLANNED_TERMS);
}

export function sortPlan(plan: PlannedTerm[]): PlannedTerm[] {
  return [...plan].sort((a, b) => (parseTerm(a.term)?.sortKey ?? 0) - (parseTerm(b.term)?.sortKey ?? 0));
}

/** Puts one term's schedule into the plan, replacing whatever was planned for that term. */
export function withPlannedTerm(plan: readonly PlannedTerm[] | undefined, term: PlannedTerm): PlannedTerm[] {
  return sortPlan([...(plan ?? []).filter((t) => t.term !== term.term), term]);
}

export function withoutPlannedTerm(plan: readonly PlannedTerm[] | undefined, termLabel: string): PlannedTerm[] {
  return (plan ?? []).filter((t) => t.term !== termLabel);
}

export const termCredits = (t: PlannedTerm): number => Math.round(t.sections.reduce((a, s) => a + s.credits, 0) * 100) / 100;

/** Planned terms that haven't started yet, given the audit's latest term (courses already on the audit win). */
export function activePlan(plan: readonly PlannedTerm[] | undefined, audit: ParsedDegreeAudit | null): PlannedTerm[] {
  if (!plan?.length) return [];
  const onAudit = new Set((audit?.courses ?? []).filter((c) => c.countsTowardEarned || c.countsTowardInProgress).map((c) => c.courseCode));
  return plan.map((t) => ({ ...t, sections: t.sections.filter((s) => !onAudit.has(s.course)) })).filter((t) => t.sections.length > 0);
}

export interface PlanCourseRef {
  course: string;
  term: string;
  crn: string;
}

/** Requirement id → planned courses that fill it. */
export function planFillsByRequirement(plan: readonly PlannedTerm[]): Map<string, PlanCourseRef[]> {
  const out = new Map<string, PlanCourseRef[]>();
  for (const t of plan) {
    for (const s of t.sections) {
      for (const f of s.countsToward) {
        const refs = out.get(f.id) ?? [];
        refs.push({ course: s.course, term: t.term, crn: s.crn });
        out.set(f.id, refs);
      }
    }
  }
  return out;
}

/** NUpath code → planned courses that carry it. */
export function planNupath(plan: readonly PlannedTerm[]): Map<NUpathCode, PlanCourseRef[]> {
  const out = new Map<NUpathCode, PlanCourseRef[]>();
  for (const t of plan) {
    for (const s of t.sections) {
      for (const code of s.nupath) {
        const refs = out.get(code) ?? [];
        refs.push({ course: s.course, term: t.term, crn: s.crn });
        out.set(code, refs);
      }
    }
  }
  return out;
}

export function plannedCredits(plan: readonly PlannedTerm[]): number {
  return Math.round(plan.reduce((a, t) => a + termCredits(t), 0) * 100) / 100;
}

/**
 * Keeps the Husky Plan when the student uploads a newer audit. The upload form only sends the
 * basic planning details, so without this a fresh audit would wipe the plan. Courses that now show
 * up on the new audit drop out on their own (see activePlan). Nothing is carried to or from the
 * sample audit.
 */
export function carryPlanForward(
  next: StudentContext,
  nextAudit: ParsedDegreeAudit,
  previous: { audit: ParsedDegreeAudit | null; context: StudentContext | null } | null,
): StudentContext {
  if (next.huskyPlan?.length) return next;
  const plan = previous?.audit && !previous.audit.header.isSample && !nextAudit.header.isSample ? (previous.context?.huskyPlan ?? []) : [];
  return plan.length ? { ...next, huskyPlan: plan } : next;
}
