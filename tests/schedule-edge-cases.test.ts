import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSchedules, type SchedulePrefs } from '../src/features/class-openings/scheduler';
import type { Candidate, RequirementSlot } from '../src/features/class-openings/candidates';
import { seatStatus, type LiveSection } from '../src/features/class-openings/types';
import { sanitizeHuskyPlan, plannedCredits, planNupath, withoutPlannedTerm, MAX_PLANNED_TERMS } from '../src/shared/schedule/husky-plan';
import type { Weekday } from '../src/shared/types/plan';

let crnSeq = 50000;
function sec(course: string, days: Weekday[], start: string, end: string, extra: Partial<LiveSection> = {}): LiveSection {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(2));
  const seatsOpen = extra.seatsOpen ?? 10;
  const waitOpen = extra.waitOpen ?? 0;
  return {
    term: '202730',
    course,
    title: `${course} title`,
    crn: String((crnSeq += 1)),
    sectionNumber: '01',
    campus: 'Boston',
    method: 'Traditional',
    scheduleType: 'Lecture',
    credits: 4,
    capacity: 40,
    enrolled: 40 - seatsOpen,
    waitCapacity: 0,
    waitTaken: 0,
    instructor: null,
    nupath: [],
    meetings: [{ days, start: toMin(start), end: toMin(end), where: null }],
    ...extra,
    seatsOpen,
    waitOpen,
    status: extra.status ?? seatStatus(seatsOpen, waitOpen),
  };
}

function cand(course: string, slots: string[], priority: number, extra: Partial<Candidate> = {}): Candidate {
  return { course, title: course, credits: 4, countsToward: slots.map((id) => ({ id, requirement: `Req ${id}` })), nupath: [], mustTake: false, eligibility: 'ELIGIBLE_NOW', checkPrerequisites: false, unlocks: [], source: 'AUDIT', priority, why: '', ...extra };
}

const SLOTS: RequirementSlot[] = [
  { id: 'A', requirement: 'Req A', category: 'MAJOR', needed: 1, nupath: null, knownOptions: 3 },
  { id: 'B', requirement: 'Req B', category: 'MAJOR', needed: 2, nupath: null, knownOptions: 3 },
  { id: 'C', requirement: 'Req C', category: 'NUPATH', needed: 1, nupath: 'ER', knownOptions: 1 },
  { id: 'D', requirement: 'Req D', category: 'ELECTIVES', needed: 1, nupath: null, knownOptions: 2 },
];

const PREFS: SchedulePrefs = { targetCredits: 16, earliestStart: null, latestEnd: null, daysOff: [], allowWaitlist: false, campuses: ['Boston'], includeOnline: false, maxOptions: 4 };


test('Campus filter excludes other campuses and online sections unless enabled', () => {
  const inputs = [
    { candidate: cand('FINA 4370', ['A'], 60), sections: [sec('FINA 4370', [1], '0900', '1000', { campus: 'London' })] },
    { candidate: cand('PHIL 1145', ['C'], 30), sections: [sec('PHIL 1145', [], '0900', '1000', { campus: 'Online', meetings: [{ days: [], start: null, end: null, where: null }] })] },
  ];
  const excluded = buildSchedules(inputs, SLOTS, PREFS);
  assert.equal(excluded.options.length, 0);
  assert.ok(excluded.courses.every((c) => c.outcome === 'OTHER_CAMPUS'));
  const included = buildSchedules(inputs, SLOTS, { ...PREFS, includeOnline: true });
  assert.equal(included.options[0].courses[0].section.course, 'PHIL 1145');
  assert.deepEqual(included.options[0].stats.days, []);
});

test('A late secondary meeting makes a section unusable; exact cutoff is allowed', () => {
  const input = { candidate: cand('FINA 4370', ['A'], 60), sections: [
    sec('FINA 4370', [1], '0900', '1000', { meetings: [{ days: [1], start: 540, end: 600, where: null }, { days: [3], start: 900, end: 961, where: null }] }),
  ] };
  const rejected = buildSchedules([input], SLOTS, { ...PREFS, latestEnd: 960 });
  assert.equal(rejected.courses[0].outcome, 'NO_FIT');
  assert.equal(rejected.options.length, 0);
  const accepted = buildSchedules([input], SLOTS, { ...PREFS, latestEnd: 961 });
  assert.equal(accepted.options[0].stats.latest, 961);
});

test('Conflicting manually added courses yield no schedule and an explicit warning', () => {
  const inputs = [
    { candidate: cand('FINA 4370', ['A'], 60, { source: 'ADDED' }), sections: [sec('FINA 4370', [1], '0900', '1100')] },
    { candidate: cand('PHIL 1145', ['C'], 30, { source: 'ADDED' }), sections: [sec('PHIL 1145', [1], '1000', '1200')] },
  ];
  const result = buildSchedules(inputs, SLOTS, PREFS);
  assert.deepEqual(result.options, []);
  assert.ok(result.warnings.some((w) => /clash/i.test(w)));
});

test('Identical meeting patterns retain the section with more available seats', () => {
  const low = sec('FINA 4370', [1], '0900', '1000', { seatsOpen: 2 });
  const high = sec('FINA 4370', [1], '0900', '1000', { seatsOpen: 15 });
  const result = buildSchedules([{ candidate: cand('FINA 4370', ['A'], 60), sections: [low, high] }], SLOTS, PREFS);
  assert.equal(result.options[0].courses[0].section.crn, high.crn);
  assert.equal(result.courses[0].usable, 1);
});

const rawSection = { course: 'fina4370', crn: '12345', credits: 4, nupath: ['ER', 'INVALID'], meetings: [{ days: [3, 1, 3, 9], start: 600, end: 660 }] };
const rawTerm = { term: 'Spring 2027', termCode: '202730', sections: [rawSection] };

test('Husky Plan sanitizes malformed browser data and duplicate section CRNs', () => {
  const plan = sanitizeHuskyPlan([{ ...rawTerm, chosenAt: 'invalid', sections: [rawSection, rawSection, { ...rawSection, crn: 'abc' }, { ...rawSection, crn: '12346', credits: -4, meetings: [{ days: [1], start: 700, end: 600 }] }] }]);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].sections.length, 2);
  assert.equal(plan[0].chosenAt, new Date(0).toISOString());
  assert.equal(plan[0].sections[0].course, 'FINA 4370');
  assert.deepEqual(plan[0].sections[0].nupath, ['ER']);
  assert.deepEqual(plan[0].sections[0].meetings[0].days, [1, 3]);
  assert.equal(plan[0].sections[1].credits, 4);
  assert.deepEqual(plan[0].sections[1].meetings[0], { days: [], start: null, end: null, where: null });
});

test('Husky Plan enforces the maximum number of saved terms', () => {
  const terms = Array.from({ length: MAX_PLANNED_TERMS + 2 }, (_, i) => ({ ...rawTerm, term: `Spring ${2027 + i}`, termCode: `${2027 + i}30` })).reverse();
  const plan = sanitizeHuskyPlan(terms);
  assert.equal(plan.length, MAX_PLANNED_TERMS);
  assert.equal(plan[0].term, 'Spring 2027');
  assert.equal(plan.at(-1)?.term, `Spring ${2027 + MAX_PLANNED_TERMS - 1}`);
});

test('Removing a planned term updates credit totals and NUpath references without mutating the original', () => {
  const plan = sanitizeHuskyPlan([rawTerm, { ...rawTerm, term: 'Fall 2027', termCode: '202810', sections: [{ ...rawSection, course: 'PHIL 1145', crn: '23456', credits: 3.5 }] }]);
  assert.equal(plannedCredits(plan), 7.5);
  assert.equal(planNupath(plan).get('ER')?.length, 2);
  const remaining = withoutPlannedTerm(plan, 'Spring 2027');
  assert.equal(plannedCredits(remaining), 3.5);
  assert.deepEqual(planNupath(remaining).get('ER'), [{ course: 'PHIL 1145', term: 'Fall 2027', crn: '23456' }]);
  assert.equal(plan.length, 2);
});
