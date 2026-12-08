/**
 * Builds weekly schedules from live sections. Pure: the same inputs always give the same options.
 *
 *   1. Each course keeps only sections that are open (or waitlist-open, if allowed), on the chosen
 *      campus, and inside the student's times and days.
 *   2. A branch-and-bound search picks sets of courses worth the most toward the degree, never two
 *      courses for a requirement that only needs one, up to the target credits, and only sets that
 *      have a clash-free choice of sections.
 *   3. For the best sets it tries every section combination and keeps the best-balanced week, the
 *      fewest days, the latest start and the most open seats.
 *   4. It returns a few options that differ in a way a student would care about, each with a reason.
 */
import { formatSh } from '@/shared/format';
import { CREDIT_RULES } from '@/shared/policy/nu-curriculum';
import { DAY_SHORT, daysUsed, earliestStart, formatClock, idleMinutes, latestEnd, meetingListsConflict } from '@/shared/schedule/time';
import type { RequirementFill, Weekday } from '@/shared/types/plan';
import type { Candidate, RequirementSlot } from '@/features/class-openings/candidates';
import type { LiveSection } from '@/features/class-openings/types';

export interface SchedulePrefs {
  /** Semester hours to aim for (16 is a standard full-time load). */
  targetCredits: number;
  /** No class may start before this (minutes after midnight). */
  earliestStart: number | null;
  /** No class may end after this. */
  latestEnd: number | null;
  daysOff: Weekday[];
  /** Allow sections that are full but have waitlist room. */
  allowWaitlist: boolean;
  /** Campuses to use, such as ["Boston"]. */
  campuses: string[];
  /** Also use online sections. */
  includeOnline: boolean;
  maxOptions?: number;
}

export interface ScheduleInput {
  candidate: Candidate;
  sections: LiveSection[];
}

export interface ScheduledCourse {
  candidate: Candidate;
  section: LiveSection;
  /** Requirements this course fills in this schedule (capped by how many each still needs). */
  fills: RequirementFill[];
}

export interface ScheduleStats {
  days: Weekday[];
  earliest: number | null;
  latest: number | null;
  waitlisted: number;
  /** Fewest open seats among the chosen sections (waitlisted ones left out). */
  tightestSeats: number | null;
  requirementsFilled: number;
  idleMinutes: number;
}

export interface ScheduleOption {
  id: string;
  label: string;
  reason: string;
  credits: number;
  courses: ScheduledCourse[];
  stats: ScheduleStats;
  warnings: string[];
}

/** NOT_ELIGIBLE: Banner says the student can't register (prerequisites or a major restriction). */
export type CourseOutcome = 'SCHEDULED' | 'NOT_OFFERED' | 'OTHER_CAMPUS' | 'FULL' | 'NO_FIT' | 'NOT_CHOSEN' | 'NOT_NEEDED' | 'NOT_ELIGIBLE';

export interface CourseReport {
  course: string;
  outcome: CourseOutcome;
  detail: string;
  /** Sections that passed the filters / all sections this term. */
  usable: number;
  total: number;
}

export interface ScheduleResult {
  options: ScheduleOption[];
  courses: CourseReport[];
  warnings: string[];
}

const MAX_SECTIONS_PER_COURSE = 10;
const MAX_NODES = 120_000;
const MAX_SETS = 60;
const SETS_TO_ARRANGE = 40;
const MAX_ARRANGEMENTS = 400;
const SHORTFALL_PENALTY_PER_SH = 12;

interface Course {
  candidate: Candidate;
  sections: LiveSection[];
  forced: boolean;
}

interface CourseSet {
  courses: Course[];
  credits: number;
  value: number;
  score: number;
  key: string;
}

interface Arrangement {
  set: CourseSet;
  sections: LiveSection[];
  stats: ScheduleStats;
  balanced: number;
}

const creditsOf = (c: Course): number => c.candidate.credits || c.sections[0]?.credits || 4;
const timed = (s: LiveSection) => s.meetings.some((m) => m.start !== null);
const onlineSection = (s: LiveSection) => /online/i.test(s.campus ?? '') || /online/i.test(s.method ?? '');

function filterSections(input: ScheduleInput, prefs: SchedulePrefs): { usable: LiveSection[]; report: Omit<CourseReport, 'course'> | null } {
  const all = input.sections;
  const total = all.length;
  if (!total) return { usable: [], report: { outcome: 'NOT_OFFERED', detail: 'Not offered this term.', usable: 0, total } };
  const campuses = new Set(prefs.campuses);
  const here = all.filter((s) => (onlineSection(s) ? prefs.includeOnline : campuses.has(s.campus ?? '')));
  if (!here.length) {
    const where = [...new Set(all.map((s) => s.campus ?? 'another campus'))].slice(0, 3).join(', ');
    return { usable: [], report: { outcome: 'OTHER_CAMPUS', detail: `Only offered in ${where} this term.`, usable: 0, total } };
  }
  const seats = here.filter((s) => s.status === 'OPEN' || (prefs.allowWaitlist && s.status === 'WAITLIST'));
  if (!seats.length) {
    const wait = here.some((s) => s.status === 'WAITLIST');
    const elsewhere = [...new Set(all.filter((s) => !here.includes(s) && s.status === 'OPEN').map((s) => (onlineSection(s) ? 'online' : (s.campus ?? 'another campus'))))].slice(0, 2);
    let detail = here.length === 1 ? 'The one section is full' : `All ${here.length} sections are full`;
    if (wait && !prefs.allowWaitlist) detail += '; some waitlists have room';
    detail += elsewhere.length ? `. Open seats ${elsewhere.map((w) => (w === 'online' ? 'online' : `in ${w}`)).join(' and ')}.` : '.';
    return { usable: [], report: { outcome: 'FULL', detail, usable: 0, total } };
  }
  const fits = seats.filter((s) =>
    s.meetings.every(
      (m) =>
        m.start === null ||
        (!m.days.some((d) => prefs.daysOff.includes(d)) && (prefs.earliestStart === null || m.start >= prefs.earliestStart) && (prefs.latestEnd === null || (m.end ?? 0) <= prefs.latestEnd)),
    ),
  );
  if (!fits.length) return { usable: [], report: { outcome: 'NO_FIT', detail: `${seats.length} open section${seats.length === 1 ? '' : 's'}, but none fit your times and days off.`, usable: 0, total } };
  // Same meeting pattern → keep the one with the most room.
  const byPattern = new Map<string, LiveSection>();
  for (const s of fits) {
    const key = JSON.stringify(s.meetings.map((m) => [m.days, m.start, m.end]));
    const prev = byPattern.get(key);
    const room = (x: LiveSection) => (x.status === 'OPEN' ? 1000 + x.seatsOpen : x.waitOpen);
    if (!prev || room(s) > room(prev)) byPattern.set(key, s);
  }
  const usable = [...byPattern.values()]
    .sort((a, b) => Number(b.status === 'OPEN') - Number(a.status === 'OPEN') || b.seatsOpen - a.seatsOpen || a.crn.localeCompare(b.crn))
    .slice(0, MAX_SECTIONS_PER_COURSE);
  return { usable, report: null };
}

/** Whether some choice of one section per course has no time clashes. */
function arrangeable(courses: readonly Course[]): boolean {
  const order = [...courses].sort((a, b) => a.sections.length - b.sections.length);
  const chosen: LiveSection[] = [];
  const go = (i: number): boolean => {
    if (i === order.length) return true;
    for (const s of order[i].sections) {
      if (chosen.some((c) => meetingListsConflict(c.meetings, s.meetings))) continue;
      chosen.push(s);
      if (go(i + 1)) return true;
      chosen.pop();
    }
    return false;
  };
  return go(0);
}

/** Requirement fills for a set, giving each requirement no more courses than it still needs. */
function assignFills(courses: readonly Course[], slots: ReadonlyMap<string, RequirementSlot>): Map<string, RequirementFill[]> {
  const used = new Map<string, number>();
  const out = new Map<string, RequirementFill[]>();
  for (const c of [...courses].sort((a, b) => b.candidate.priority - a.candidate.priority)) {
    const fills = c.candidate.countsToward.filter((r) => {
      const slot = slots.get(r.id);
      if (!slot) return false;
      const n = used.get(r.id) ?? 0;
      if (n >= slot.needed) return false;
      used.set(r.id, n + 1);
      return true;
    });
    out.set(c.candidate.course, fills);
  }
  return out;
}

function findSets(courses: Course[], slots: ReadonlyMap<string, RequirementSlot>, prefs: SchedulePrefs): CourseSet[] {
  const forced = courses.filter((c) => c.forced);
  const optional = courses.filter((c) => !c.forced).sort((a, b) => b.candidate.priority - a.candidate.priority);
  const maxCredits = prefs.targetCredits;
  const found = new Map<string, CourseSet>();
  let nodes = 0;
  const used = new Map<string, number>();

  const gain = (c: Course): number => {
    if (c.forced) return 0;
    const open = c.candidate.countsToward.filter((r) => (used.get(r.id) ?? 0) < (slots.get(r.id)?.needed ?? 0));
    if (!open.length) return Number.NEGATIVE_INFINITY;
    return c.candidate.priority - 8 * (c.candidate.countsToward.length - open.length);
  };
  const take = (c: Course, delta: 1 | -1) => {
    for (const r of c.candidate.countsToward) used.set(r.id, (used.get(r.id) ?? 0) + delta);
  };
  const record = (chosen: Course[], credits: number, value: number) => {
    if (!chosen.length) return;
    const key = chosen.map((c) => c.candidate.course).sort().join('|');
    if (found.has(key)) return;
    const shortfall = Math.max(0, prefs.targetCredits - credits);
    found.set(key, { courses: [...chosen], credits, value, score: value - SHORTFALL_PENALTY_PER_SH * shortfall, key });
  };

  const forcedCredits = forced.reduce((a, c) => a + creditsOf(c), 0);
  for (const c of forced) take(c, 1);
  if (forced.length && !arrangeable(forced)) return [];
  const chosen: Course[] = [...forced];

  // Best possible value still to come, for pruning: the next k priorities in sorted order.
  const optimistic = (from: number, creditsLeft: number): number => {
    let total = 0;
    let left = creditsLeft;
    for (let i = from; i < optional.length && left > 0; i += 1) {
      const cr = creditsOf(optional[i]);
      if (cr > left) continue;
      total += optional[i].candidate.priority;
      left -= cr;
    }
    return total;
  };
  const worstKept = (): number => {
    if (found.size < MAX_SETS) return Number.NEGATIVE_INFINITY;
    return Math.min(...[...found.values()].map((s) => s.score));
  };

  const dfs = (i: number, credits: number, value: number) => {
    nodes += 1;
    if (nodes > MAX_NODES) return;
    record(chosen, credits, value);
    if (found.size > MAX_SETS * 2) {
      // Trim to the best MAX_SETS so the bound stays useful.
      const keep = [...found.values()].sort((a, b) => b.score - a.score).slice(0, MAX_SETS);
      found.clear();
      for (const s of keep) found.set(s.key, s);
    }
    if (value + optimistic(i, maxCredits - credits) < worstKept()) return;
    for (let j = i; j < optional.length; j += 1) {
      const c = optional[j];
      const cr = creditsOf(c);
      if (credits + cr > maxCredits) continue;
      const g = gain(c);
      if (g === Number.NEGATIVE_INFINITY) continue;
      chosen.push(c);
      if (arrangeable(chosen)) {
        take(c, 1);
        dfs(j + 1, credits + cr, value + g);
        take(c, -1);
      }
      chosen.pop();
      if (nodes > MAX_NODES) return;
    }
  };
  dfs(0, forcedCredits, 0);
  return [...found.values()].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key)).slice(0, MAX_SETS);
}

function statsFor(sections: readonly LiveSection[], fillsCount: number): ScheduleStats {
  const lists = sections.map((s) => s.meetings);
  const open = sections.filter((s) => s.status === 'OPEN');
  return {
    days: daysUsed(lists),
    earliest: earliestStart(lists),
    latest: latestEnd(lists),
    waitlisted: sections.filter((s) => s.status !== 'OPEN').length,
    tightestSeats: open.length ? Math.min(...open.map((s) => s.seatsOpen)) : null,
    requirementsFilled: fillsCount,
    idleMinutes: idleMinutes(lists),
  };
}

function arrangements(set: CourseSet, fillsCount: number): Arrangement[] {
  const order = [...set.courses].sort((a, b) => a.sections.length - b.sections.length);
  const out: Arrangement[] = [];
  const chosen: LiveSection[] = [];
  const go = (i: number) => {
    if (out.length >= MAX_ARRANGEMENTS) return;
    if (i === order.length) {
      const stats = statsFor(chosen, fillsCount);
      const early = stats.earliest !== null && stats.earliest < 540 ? (540 - stats.earliest) / 30 : 0;
      const balanced = -6 * stats.days.length - 0.02 * stats.idleMinutes - 25 * stats.waitlisted + Math.min(stats.tightestSeats ?? 0, 10) * 0.5 - early;
      out.push({ set, sections: [...chosen], stats, balanced });
      return;
    }
    for (const s of order[i].sections) {
      if (chosen.some((c) => meetingListsConflict(c.meetings, s.meetings))) continue;
      chosen.push(s);
      go(i + 1);
      chosen.pop();
    }
  };
  go(0);
  return out;
}

const best = <T>(items: readonly T[], better: (a: T, b: T) => number): T | null => items.reduce<T | null>((acc, x) => (acc === null || better(x, acc) < 0 ? x : acc), null);
const dayList = (days: readonly Weekday[]) => days.map((d) => DAY_SHORT[d]).join(', ');
const names = (items: string[]) => (items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** Builds the schedule options. `slots` come from buildCandidates. */
export function buildSchedules(inputs: readonly ScheduleInput[], slotList: readonly RequirementSlot[], prefs: SchedulePrefs): ScheduleResult {
  const slots = new Map(slotList.map((s) => [s.id, s]));
  const reports = new Map<string, CourseReport>();
  const courses: Course[] = [];
  for (const input of inputs) {
    const { usable, report } = filterSections(input, prefs);
    if (report) {
      reports.set(input.candidate.course, { course: input.candidate.course, ...report });
      continue;
    }
    courses.push({ candidate: input.candidate, sections: usable, forced: input.candidate.source === 'ADDED' });
    reports.set(input.candidate.course, { course: input.candidate.course, outcome: 'NOT_CHOSEN', detail: `${usable.length} section${usable.length === 1 ? '' : 's'} fit${usable.length === 1 ? 's' : ''} your filters.`, usable: usable.length, total: input.sections.length });
  }

  const warnings: string[] = [];
  const forcedMissing = inputs.filter((i) => i.candidate.source === 'ADDED' && !courses.some((c) => c.candidate.course === i.candidate.course));
  for (const f of forcedMissing) warnings.push(`${f.candidate.course} couldn't be scheduled: ${reports.get(f.candidate.course)?.detail ?? 'no usable section'}`);

  const sets = findSets(courses, slots, prefs);
  if (!sets.length) {
    if (courses.some((c) => c.forced)) warnings.push('The courses you added clash with each other in every section combination.');
    return { options: [], courses: [...reports.values()], warnings };
  }

  const fillsBySet = new Map(sets.map((s) => [s.key, assignFills(s.courses, slots)]));
  const fillCount = (s: CourseSet) => new Set([...(fillsBySet.get(s.key)?.values() ?? [])].flat().map((f) => f.id)).size;
  const all: Arrangement[] = sets.slice(0, SETS_TO_ARRANGE).flatMap((s) => arrangements(s, fillCount(s)));
  if (!all.length) return { options: [], courses: [...reports.values()], warnings };

  const top = sets[0];
  const nearBest = (a: Arrangement) => a.set.score >= top.score - Math.max(15, Math.abs(top.score) * 0.12);
  const near = all.filter(nearBest);
  const byBalance = (a: Arrangement, b: Arrangement) => b.set.score - a.set.score || b.balanced - a.balanced;

  const picks: Array<{ a: Arrangement; label: string; reason: string }> = [];
  const crnKey = (a: Arrangement) => a.sections.map((s) => s.crn).sort().join('|');
  const add = (a: Arrangement | null, label: string, reason: string) => {
    if (!a || picks.some((p) => crnKey(p.a) === crnKey(a))) return false;
    picks.push({ a, label, reason });
    return true;
  };

  const first = best(all.filter((a) => a.set === top), (a, b) => b.balanced - a.balanced) as Arrangement;
  const filled = [...new Set([...(fillsBySet.get(top.key)?.values() ?? [])].flat().map((f) => f.requirement))];
  add(first, 'Best for your degree', filled.length ? `Covers the most ground: ${names(filled.slice(0, 4))}${filled.length > 4 ? ` and ${filled.length - 4} more` : ''}.` : 'The strongest set of courses that fit your filters.');

  const fewest = best(near, (a, b) => a.stats.days.length - b.stats.days.length || byBalance(a, b));
  if (fewest && fewest.stats.days.length < first.stats.days.length) add(fewest, 'Fewest days on campus', `Classes only on ${dayList(fewest.stats.days)}.`);

  const late = best(near, (a, b) => (b.stats.earliest ?? 0) - (a.stats.earliest ?? 0) || byBalance(a, b));
  if (late && late.stats.earliest !== null && first.stats.earliest !== null && late.stats.earliest >= first.stats.earliest + 60) {
    add(late, 'Later mornings', `Nothing starts before ${formatClock(late.stats.earliest)}.`);
  }

  const topCourses = new Set(top.courses.map((c) => c.candidate.course));
  const differs = (a: Arrangement) => {
    const shared = a.set.courses.filter((c) => topCourses.has(c.candidate.course)).length;
    return a.set.courses.length - shared >= Math.min(2, Math.max(1, top.courses.length - 1));
  };
  const alternative = best(all.filter(differs), byBalance);
  if (alternative) {
    const ins = alternative.set.courses.map((c) => c.candidate.course).filter((c) => !topCourses.has(c));
    const outs = [...topCourses].filter((c) => !alternative.set.courses.some((x) => x.candidate.course === c));
    add(alternative, 'Different courses', outs.length ? `Takes ${names(ins)} instead of ${names(outs)}.` : `Adds ${names(ins)}.`);
  }

  if (first.stats.waitlisted > 0 || (first.stats.tightestSeats ?? 99) <= 3) {
    const safe = best(near.filter((a) => a.stats.waitlisted === 0), (a, b) => (b.stats.tightestSeats ?? 0) - (a.stats.tightestSeats ?? 0) || byBalance(a, b));
    if (safe && (safe.stats.tightestSeats ?? 0) > (first.stats.tightestSeats ?? 0)) add(safe, 'Most open seats', `Every section has at least ${safe.stats.tightestSeats} open seats, so it's the safest to register for.`);
  }

  const maxOptions = Math.max(1, Math.min(prefs.maxOptions ?? 4, 6));
  for (const a of [...all].sort(byBalance)) {
    if (picks.length >= Math.min(3, maxOptions)) break;
    if (a.set === top && picks.length > 0) continue;
    add(a, 'Another good fit', 'Close to the best option, with a different mix.');
  }

  const options: ScheduleOption[] = picks.slice(0, maxOptions).map(({ a, label, reason }, i) => {
    const fills = fillsBySet.get(a.set.key) ?? new Map<string, RequirementFill[]>();
    const scheduled: ScheduledCourse[] = a.set.courses
      .map((c) => ({ candidate: c.candidate, section: a.sections.find((s) => s.course === c.candidate.course) as LiveSection, fills: fills.get(c.candidate.course) ?? [] }))
      .sort((x, y) => (x.section.meetings[0]?.start ?? 9999) - (y.section.meetings[0]?.start ?? 9999) || x.candidate.course.localeCompare(y.candidate.course));
    const credits = Math.round(a.set.credits * 100) / 100;
    const optionWarnings: string[] = [];
    if (credits > CREDIT_RULES.overloadReviewThresholdSh) optionWarnings.push(`${formatSh(credits)} SH is over ${CREDIT_RULES.overloadReviewThresholdSh} SH, which needs your advisor's approval.`);
    if (credits < CREDIT_RULES.fullTimeMinimumSh) optionWarnings.push(`${formatSh(credits)} SH is below the ${CREDIT_RULES.fullTimeMinimumSh} SH full-time minimum.`);
    for (const c of scheduled) {
      if (c.section.status === 'WAITLIST') optionWarnings.push(`${c.candidate.course} (CRN ${c.section.crn}) is full; you'd join a waitlist with ${c.section.waitOpen} spot${c.section.waitOpen === 1 ? '' : 's'} left.`);
      if (c.candidate.checkPrerequisites) optionWarnings.push(`Prerequisites for ${c.candidate.course} weren't checked; confirm them in the catalog.`);
      if (c.candidate.eligibility === 'ELIGIBLE_AFTER_IN_PROGRESS') optionWarnings.push(`${c.candidate.course} needs your current courses (or earlier planned ones) finished first.`);
    }
    return { id: `option-${i + 1}`, label, reason, credits, courses: scheduled, stats: a.stats, warnings: optionWarnings };
  });

  for (const o of options) for (const c of o.courses) {
    const r = reports.get(c.candidate.course);
    if (r) reports.set(c.candidate.course, { ...r, outcome: 'SCHEDULED', detail: `In ${options.filter((x) => x.courses.some((y) => y.candidate.course === c.candidate.course)).length} of ${options.length} options.` });
  }
  return { options, courses: [...reports.values()], warnings };
}
