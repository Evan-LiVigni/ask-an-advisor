import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { catalog, sampleAudit, sampleCtx } from './helpers';
import { SAMPLE_AUDIT_TEXT } from '../src/features/degree-audit/sample-audit';
import { parseAuditText } from '../src/features/degree-audit/parser';
import { decodeEntities, parseBannerSection, parseBannerTerms } from '../src/features/class-openings/banner/parse';
import { parseBannerPrerequisites, parseBannerRestrictions, parseBannerSubjects, type SectionDetails } from '../src/features/class-openings/banner/section-details';
import { judgeSection } from '../src/features/class-openings/eligibility';
import { auditPrereqRecords } from '../src/features/degree-audit/tools/records';
import { createBannerClient, BannerError } from '../src/features/class-openings/banner/client';
import { parseSearchNeuCourse } from '../src/features/class-openings/searchneu';
import { bannerTermCode, createClassOpeningsService, defaultTerm } from '../src/features/class-openings/service';
import { addNupathCandidates, buildCandidates, type Candidate, type RequirementSlot } from '../src/features/class-openings/candidates';
import { buildSchedules, type SchedulePrefs } from '../src/features/class-openings/scheduler';
import { buildScheduleResponse, readPrefs } from '../src/features/class-openings/api';
import type { ClassOpeningsService } from '../src/features/class-openings/service';
import { seatStatus, type LiveSection } from '../src/features/class-openings/types';
import { classOpeningsTools } from '../src/features/class-openings/tools';
import { parseTerm } from '../src/shared/academic/terms';
import { formatMeeting, formatRange, meetingListsConflict, meetingsOverlap } from '../src/shared/schedule/time';
import { activePlan, planFillsByRequirement, sanitizeHuskyPlan, withPlannedTerm } from '../src/shared/schedule/husky-plan';
import { sanitizeStudentContext } from '../src/shared/student-context';
import { buildTimeline } from '../src/shared/timeline';
import type { PlannedTerm, Weekday } from '../src/shared/types/plan';

const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'class-openings', name), 'utf8')) as unknown;
const bannerRows = (fixture('banner-search.json') as { data: unknown[] }).data;

/* ---------------------------------------------------------------- Banner and SearchNEU parsing */

test('Banner rows become sections with seats, waitlists, meetings and NUpath', () => {
  const sections = bannerRows.map(parseBannerSection).filter((s): s is LiveSection => s !== null);
  assert.equal(sections.length, 7);
  const fina = sections.find((s) => s.crn === '30332')!;
  assert.equal(fina.course, 'FINA 3301');
  assert.equal(fina.title, 'Corporate Finance');
  assert.equal(fina.status, 'FULL');
  assert.equal(fina.credits, 4);
  assert.deepEqual(fina.meetings, [{ days: [2, 5], start: 9 * 60 + 50, end: 11 * 60 + 30, where: 'Dodge Hall 050' }]);
  assert.equal(formatMeeting(fina.meetings[0]), 'Tue, Fri 9:50–11:30 am');

  const econ = sections.find((s) => s.crn === '30374')!;
  assert.equal(econ.status, 'WAITLIST', 'full but the waitlist has room');
  assert.deepEqual(econ.nupath.sort(), ['AD', 'SI']);
  assert.equal(sections.find((s) => s.crn === '34231')!.nupath[0], 'WD');
  assert.equal(sections.find((s) => s.crn === '31376')!.instructor, 'Rivera, Ana');

  const online = sections.find((s) => s.crn === '32298')!;
  assert.equal(online.campus, 'Online');
  assert.equal(online.meetings[0].start, null);
  const london = sections.find((s) => s.crn === '42836')!;
  assert.equal(london.meetings.length, 2, 'two different meeting times stay separate');
});

test('Banner term list keeps undergraduate semesters only', () => {
  const terms = parseBannerTerms(fixture('banner-terms.json'));
  assert.deepEqual(terms.map((t) => t.code), ['202730', '202710', '202650', '202630']);
  assert.equal(terms[0].label, 'Spring 2027');
  assert.equal(terms[1].label, 'Fall 2026');
  assert.equal(terms[0].viewOnly, false);
  assert.equal(terms[2].viewOnly, true);
});

test('Banner term codes and the default term', () => {
  assert.equal(bannerTermCode(parseTerm('Spring 2027')), '202730');
  assert.equal(bannerTermCode(parseTerm('Fall 2026')), '202710');
  assert.equal(bannerTermCode(parseTerm('Summer 1 2027')), '202740');
  const terms = parseBannerTerms(fixture('banner-terms.json'));
  assert.equal(defaultTerm(terms, null, new Date('2026-12-07T12:00:00Z'))?.code, '202730', 'next term after the current fall');
  assert.equal(defaultTerm(terms, 'Fall 2026', new Date('2026-12-07T12:00:00Z'))?.code, '202710', 'the planning term wins when listed');
});

test('SearchNEU sections use Sunday-first day numbers and carry instructors', () => {
  const raw = fixture('searchneu-fina3301.json') as { course: unknown; sections: unknown };
  const offering = parseSearchNeuCourse(raw.course, raw.sections, '202730');
  assert.equal(offering.course, 'FINA 3301');
  const s = offering.sections.find((x) => x.crn === '30332')!;
  assert.deepEqual(s.meetings[0].days, [2, 5], 'Tuesday and Friday, matching Banner');
  assert.equal(s.meetings[0].start, 590);
  assert.equal(s.instructor, 'Ai, Mengchao');
  assert.equal(offering.sections.find((x) => x.crn === '40849')!.status, 'OPEN');
});

/* ---------------------------------------------------------------- Banner client */

function fakeBanner(opts: { failFirstSearch?: boolean; rows?: unknown[]; down?: boolean } = {}) {
  const calls: Array<{ url: string; method: string; cookie: string | null; body: string | null }> = [];
  let searches = 0;
  const fetchImpl = (async (input: unknown, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', cookie: init?.headers?.Cookie ?? null, body: init?.body ?? null });
    if (opts.down) throw new TypeError('fetch failed');
    if (url.includes('/term/search')) {
      const headers = new Headers();
      headers.append('Set-Cookie', 'JSESSIONID=ABC123; Path=/StudentRegistrationSsb; Secure; HttpOnly');
      headers.append('Set-Cookie', 'nubanner-cookie=999.1.2; path=/; Httponly; Secure');
      return new Response(JSON.stringify({ fwdURL: '/StudentRegistrationSsb/ssb/classSearch/classSearch' }), { headers });
    }
    if (url.includes('resetDataForm')) return new Response('true');
    if (url.includes('getTerms')) return new Response(JSON.stringify(fixture('banner-terms.json')));
    if (url.includes('/searchResults/searchResults')) {
      searches += 1;
      if (opts.failFirstSearch && searches === 1) return new Response(JSON.stringify({ success: false, data: null }));
      const rows = opts.rows ?? bannerRows;
      const wanted = new URL(url).searchParams.get('txt_subjectcoursecombo')?.split(',') ?? null;
      const data = wanted ? rows.filter((r) => wanted.includes((r as { subjectCourse: string }).subjectCourse)) : rows;
      return new Response(JSON.stringify({ success: true, totalCount: data.length, data }));
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls, searches: () => searches };
}

test('Banner client picks the term, sends the session cookies, and searches several courses at once', async () => {
  const site = fakeBanner();
  const client = createBannerClient({ fetchImpl: site.fetchImpl, minIntervalMs: 0, baseUrl: 'https://banner.test/ssb' });
  const result = await client.search('202730', { txt_subjectcoursecombo: 'FINA3301,ECON1116' });
  assert.equal(result.rows.length, 5);
  assert.match(site.calls[0].url, /\/term\/search/);
  assert.match(site.calls[0].body ?? '', /term=202730/);
  const search = site.calls.find((c) => c.url.includes('searchResults'))!;
  assert.equal(search.cookie, 'JSESSIONID=ABC123; nubanner-cookie=999.1.2');
  assert.match(search.url, /txt_term=202730/);
  assert.ok(site.calls.some((c) => c.url.includes('resetDataForm')), 'clears the previous search first');
});

test('Banner client starts a fresh session when Banner forgets the term', async () => {
  const site = fakeBanner({ failFirstSearch: true });
  const client = createBannerClient({ fetchImpl: site.fetchImpl, minIntervalMs: 0, baseUrl: 'https://banner.test/ssb' });
  const result = await client.search('202730', { txt_subjectcoursecombo: 'FINA3301' });
  assert.equal(result.rows.length, 1);
  assert.equal(site.calls.filter((c) => c.url.includes('/term/search')).length, 2);
});

test('Banner client reports an unreachable site as OFFLINE', async () => {
  const client = createBannerClient({ fetchImpl: fakeBanner({ down: true }).fetchImpl, minIntervalMs: 0, baseUrl: 'https://banner.test/ssb' });
  await assert.rejects(client.search('202730', {}), (e: unknown) => e instanceof BannerError && e.problem === 'OFFLINE');
});

/* ---------------------------------------------------------------- live service */

test('Live lookup caches for three minutes and marks courses that are not offered', async () => {
  const site = fakeBanner();
  let clock = Date.parse('2026-12-07T15:00:00Z');
  const service = createClassOpeningsService({ banner: createBannerClient({ fetchImpl: site.fetchImpl, minIntervalMs: 0, baseUrl: 'https://banner.test/ssb' }), now: () => clock });
  const first = await service.lookup('202730', ['FINA3301', 'ECON 1116', 'DS 2000']);
  assert.equal(first.source, 'BANNER');
  assert.equal(first.courses.find((c) => c.course === 'ECON 1116')!.sections.length, 4);
  assert.equal(first.courses.find((c) => c.course === 'DS 2000')!.offered, false);
  const searches = site.searches();
  await service.lookup('202730', ['FINA 3301']);
  assert.equal(site.searches(), searches, 'second look comes from the cache');
  clock += 4 * 60_000;
  await service.lookup('202730', ['FINA 3301']);
  assert.equal(site.searches(), searches + 1, 'stale after three minutes');
});

test('Live lookup falls back to SearchNEU when Banner is down', async () => {
  const raw = fixture('searchneu-fina3301.json') as { course: unknown; sections: unknown };
  const searchNeuFetch = (async (input: unknown) => {
    const url = String(input);
    if (url.includes('/sections')) return new Response(JSON.stringify(raw.sections));
    if (url.includes('courseNumber=3301')) return new Response(JSON.stringify(raw.course));
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
  }) as typeof fetch;
  const service = createClassOpeningsService({ banner: createBannerClient({ fetchImpl: fakeBanner({ down: true }).fetchImpl, minIntervalMs: 0, baseUrl: 'https://banner.test/ssb' }), searchNeuFetch });
  const result = await service.lookup('202730', ['FINA 3301', 'ACCT 9999']);
  assert.equal(result.source, 'SEARCHNEU');
  assert.match(result.problem ?? '', /SearchNEU/);
  assert.equal(result.courses[0].sections.length, 2);
  assert.equal(result.courses[1].offered, false);
});

/* ---------------------------------------------------------------- schedule building */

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

function scenario() {
  return [
    { candidate: cand('FINA 4370', ['A'], 60), sections: [sec('FINA 4370', [1, 4], '0800', '0940'), sec('FINA 4370', [2, 5], '1335', '1515')] },
    { candidate: cand('FINA 4219', ['A'], 55), sections: [sec('FINA 4219', [2, 5], '0950', '1130')] },
    { candidate: cand('MKTG 3401', ['B'], 40), sections: [sec('MKTG 3401', [1, 4], '1145', '1325'), sec('MKTG 3401', [3], '1800', '2120')] },
    { candidate: cand('MKTG 2301', ['B'], 38), sections: [sec('MKTG 2301', [2, 5], '1145', '1325')] },
    { candidate: cand('PHIL 1145', ['C'], 30), sections: [sec('PHIL 1145', [1, 3, 4], '1030', '1135'), sec('PHIL 1145', [2, 5], '1500', '1640')] },
    { candidate: cand('THTR 1120', ['D'], 12), sections: [sec('THTR 1120', [3], '1400', '1700')] },
    { candidate: cand('ECON 1116', ['D'], 11), sections: [sec('ECON 1116', [2, 5], '0800', '0940', { seatsOpen: 0, waitOpen: 3 })] },
    { candidate: cand('MATH 2331', ['D'], 10), sections: [] },
  ];
}

test('Schedules never clash, respect requirement limits and aim for the target credits', () => {
  const result = buildSchedules(scenario(), SLOTS, PREFS);
  assert.ok(result.options.length >= 2, 'more than one option');
  for (const option of result.options) {
    const sections = option.courses.map((c) => c.section);
    for (let i = 0; i < sections.length; i += 1) for (let j = i + 1; j < sections.length; j += 1) assert.equal(meetingListsConflict(sections[i].meetings, sections[j].meetings), false, `${option.label} has a clash`);
    const reqA = option.courses.filter((c) => c.candidate.countsToward.some((r) => r.id === 'A'));
    assert.ok(reqA.length <= 1, 'requirement A needs one course, so never two');
    assert.ok(option.credits <= 16);
    assert.ok(option.courses.every((c) => c.section.status === 'OPEN'), 'no waitlisted sections unless allowed');
  }
  const first = result.options[0];
  assert.equal(first.label, 'Best for your degree');
  assert.equal(first.credits, 16);
  assert.deepEqual(first.courses.map((c) => c.candidate.course).sort(), ['FINA 4370', 'MKTG 2301', 'MKTG 3401', 'PHIL 1145']);
  assert.equal(new Set(result.options.map((o) => o.courses.map((c) => c.section.crn).sort().join())).size, result.options.length, 'options are all different');
  const math = result.courses.find((c) => c.course === 'MATH 2331')!;
  assert.equal(math.outcome, 'NOT_OFFERED');
  const econ = result.courses.find((c) => c.course === 'ECON 1116')!;
  assert.equal(econ.outcome, 'FULL');
});

test('Days off and an earliest start remove sections; waitlists can be allowed', () => {
  const noFridays = buildSchedules(scenario(), SLOTS, { ...PREFS, daysOff: [5], earliestStart: 9 * 60 });
  for (const o of noFridays.options) {
    for (const c of o.courses) for (const m of c.section.meetings) {
      assert.ok(!m.days.includes(5), 'nothing on Friday');
      assert.ok((m.start ?? 9999) >= 540, 'nothing before 9');
    }
  }
  assert.equal(noFridays.courses.find((c) => c.course === 'FINA 4219')!.outcome, 'NO_FIT');

  const waitlist = buildSchedules(scenario(), SLOTS, { ...PREFS, allowWaitlist: true, targetCredits: 20 });
  assert.notEqual(waitlist.courses.find((c) => c.course === 'ECON 1116')!.outcome, 'FULL');
});

test('Courses the student adds are in every option', () => {
  const inputs = scenario();
  inputs[5] = { candidate: cand('THTR 1120', [], 112, { source: 'ADDED', eligibility: 'ADDED' }), sections: inputs[5].sections };
  const result = buildSchedules(inputs, SLOTS, PREFS);
  assert.ok(result.options.length > 0);
  for (const o of result.options) assert.ok(o.courses.some((c) => c.candidate.course === 'THTR 1120'));
});

test('A fewest-days option appears when a nearly-as-good set saves a day', () => {
  const inputs = [
    { candidate: cand('AAAA 1000', ['B'], 50), sections: [sec('AAAA 1000', [1, 3], '0900', '1040')] },
    { candidate: cand('BBBB 1000', ['B'], 49), sections: [sec('BBBB 1000', [5], '0900', '1200')] },
    { candidate: cand('CCCC 1000', ['B'], 45), sections: [sec('CCCC 1000', [2, 4], '0900', '1040')] },
    { candidate: cand('DDDD 1000', ['B'], 44), sections: [sec('DDDD 1000', [2, 4], '1100', '1240')] },
  ];
  const result = buildSchedules(inputs, SLOTS, { ...PREFS, targetCredits: 8 });
  assert.deepEqual(result.options[0].stats.days, [1, 3, 5]);
  const fewest = result.options.find((o) => o.label === 'Fewest days on campus');
  assert.ok(fewest, 'fewest-days option offered');
  assert.deepEqual(fewest!.stats.days, [2, 4]);
  assert.match(fewest!.reason, /Tue, Thu/);
});

/* ---------------------------------------------------------------- candidates from the audit */

test('Candidates come from the audit: must-take first, nothing already taken', () => {
  const audit = sampleAudit();
  const pool = buildCandidates(audit, catalog, { termLabel: 'Spring 2027' });
  const codes = pool.candidates.map((c) => c.course);
  assert.ok(codes.includes('STRT 4501'), 'the must-take capstone');
  assert.equal(pool.candidates.find((c) => c.course === 'STRT 4501')!.mustTake, true);
  assert.ok(codes.includes('FINA 2730'));
  const taken = new Set(audit.courses.filter((c) => c.countsTowardEarned || c.countsTowardInProgress).map((c) => c.courseCode));
  assert.ok(codes.every((c) => !taken.has(c)), 'never a course already taken or in progress');
  assert.ok(pool.slots.some((s) => s.id === 'R08.2'));
  assert.ok(pool.nupathGaps.some((s) => s.nupath === 'ER'), 'ER has no catalog options, so it needs a live search');
  assert.ok(pool.candidates[0].mustTake || pool.candidates[0].priority >= pool.candidates[1].priority);
});

test('Courses planned for another term are left out and their requirements count as covered', () => {
  const audit = sampleAudit();
  const plan: PlannedTerm[] = [{ term: 'Summer 1 2027', termCode: '202740', optionLabel: 'Best for your degree', chosenAt: '2026-12-07T00:00:00Z', sections: [{ course: 'STRT 4501', title: 'Strategy in Action', crn: '41000', credits: 4, meetings: [], instructor: null, campus: 'Boston', seatsWhenChosen: 5, waitlisted: false, countsToward: [{ id: 'R05.7', requirement: 'Strategy in Action' }, { id: 'R04.13', requirement: 'Capstone' }], nupath: ['CE'] }] }];
  const pool = buildCandidates(audit, catalog, { termLabel: 'Fall 2027', huskyPlan: plan, exclude: ['FINA 2730'] });
  assert.ok(!pool.candidates.some((c) => c.course === 'STRT 4501'));
  assert.ok(!pool.candidates.some((c) => c.course === 'FINA 2730'), 'the student removed it');
  assert.ok(!pool.slots.some((s) => s.id === 'R05.7'), 'covered by the plan');
  const added = buildCandidates(audit, catalog, { termLabel: 'Fall 2027', include: ['PHIL 1145'] });
  const phil = added.candidates.find((c) => c.course === 'PHIL 1145')!;
  assert.equal(phil.source, 'ADDED');
});

test('Live NUpath search fills requirements the catalog cannot', () => {
  const audit = sampleAudit();
  const pool = buildCandidates(audit, catalog, { termLabel: 'Spring 2027' });
  const er = pool.slots.find((s) => s.nupath === 'ER')!;
  const sections = [sec('PHIL 1145', [2, 5], '0950', '1130', { nupath: ['ER', 'DD'] }), sec('PHIL 5001', [2], '1800', '2100', { nupath: ['ER'] })];
  const added = addNupathCandidates(pool, sections, audit, catalog, 'Spring 2027');
  assert.equal(added.length, 1, 'graduate courses are skipped');
  assert.equal(added[0].course, 'PHIL 1145');
  assert.ok(added[0].countsToward.some((r) => r.id === er.id));
  assert.ok(added[0].countsToward.length >= 2, 'also counts toward the open DD requirement');
  assert.equal(added[0].checkPrerequisites, true);
});

test('Live NUpath search skips other majors\' capstones and never fills CE or WI', () => {
  const audit = sampleAudit();
  const pool = buildCandidates(audit, catalog, { termLabel: 'Spring 2027' });
  assert.ok(pool.slots.some((s) => s.nupath === 'CE') || pool.slots.some((s) => s.nupath === 'WI'), 'the sample audit has an open in-major NUpath');
  assert.ok(!pool.nupathGaps.some((g) => g.nupath === 'CE' || g.nupath === 'WI'), 'no live search for in-major attributes');
  const sections = [
    sec('BIOE 4792', [3, 5], '1145', '1325', { nupath: ['CE', 'EI', 'WI'] }),
    sec('GAME 3800', [1, 4], '1335', '1515', { nupath: ['EI', 'WI'] }),
  ];
  const added = addNupathCandidates(pool, sections, audit, catalog, 'Spring 2027');
  assert.ok(!added.some((c) => c.course === 'BIOE 4792'), 'a bioengineering capstone is not suggested to a business student');
  const game = added.find((c) => c.course === 'GAME 3800');
  assert.ok(game, 'still useful for EI');
  const ids = new Set(pool.slots.filter((s) => s.nupath === 'WI' || s.nupath === 'CE').map((s) => s.id));
  assert.ok(!game!.countsToward.some((r) => ids.has(r.id)), 'WI from another program does not count');
});

test('Live NUpath search only fills requirements the audit lists by attribute', () => {
  // WD names its courses (ENGW 3304 or ENGW 3315), so a JRNL course carrying WD must not be added for it.
  const text = SAMPLE_AUDIT_TEXT.replace(
    '  IP 10) ADVANCED WRITING IN THE DISCIPLINES (WD)\n           FL26 ENGW3304   4.00 IP   ADV WRITING BUS ADMIN PROFESSIONS',
    '   - 10) ADVANCED WRITING IN THE DISCIPLINES (WD)\n           NEEDS:  1 COURSE\n           SELECT FROM: ENGW3304 ENGW3315',
  );
  assert.notEqual(text, SAMPLE_AUDIT_TEXT);
  const audit = parseAuditText(text, { isSample: true });
  const pool = buildCandidates(audit, catalog, { termLabel: 'Spring 2027' });
  const wd = pool.slots.find((x) => x.nupath === 'WD')!;
  const ei = pool.slots.find((x) => x.nupath === 'EI')!;
  assert.equal(wd.byAttribute, false);
  assert.equal(ei.byAttribute, true);
  assert.ok(!pool.nupathGaps.some((g) => g.id === wd.id));
  const added = addNupathCandidates(pool, [sec('JRNL 2301', [1, 4], '1335', '1515', { nupath: ['WD', 'EI'] })], audit, catalog, 'Spring 2027');
  const jrnl = added.find((c) => c.course === 'JRNL 2301');
  assert.ok(jrnl, 'still useful for EI');
  assert.ok(!jrnl!.countsToward.some((r) => r.id === wd.id), 'but not for a WD list that names its courses');
});

test('Section text: HTML entities, placeholder instructors, and why a course is full', () => {
  assert.equal(decodeEntities('Senior Design Project&mdash;Structural &amp; Lab&#39;s'), 'Senior Design Project\u2014Structural & Lab\'s');
  const raw = structuredClone(fixture('searchneu-fina3301.json')) as { course: unknown; sections: Array<Record<string, unknown>> };
  for (const x of raw.sections) x.faculty = 'NA';
  const offering = parseSearchNeuCourse(raw.course, raw.sections, '202730');
  assert.ok(offering.sections.every((x) => x.instructor === null), 'SearchNEU writes NA when no one is assigned');

  const full = (campus: string, open = 0) => sec('STRT 4501', [2, 5], '0950', '1130', { seatsOpen: open, campus });
  const result = buildSchedules([{ candidate: cand('STRT 4501', ['A'], 50), sections: [full('Boston'), full('Boston'), full('New York, NY', 16)] }], SLOTS, PREFS);
  assert.equal(result.courses[0].detail, 'All 2 sections are full. Open seats in New York, NY.');
  const one = buildSchedules([{ candidate: cand('STRT 4501', ['A'], 50), sections: [full('Boston')] }], SLOTS, PREFS);
  assert.equal(one.courses[0].detail, 'The one section is full.');
});

test('Schedule response: sample audit, fake live data, distinct options', async () => {
  const live = new Map<string, LiveSection[]>([
    ['STRT 4501', [sec('STRT 4501', [2, 5], '1335', '1515'), sec('STRT 4501', [1, 4], '0950', '1130')]],
    ['FINA 2730', [sec('FINA 2730', [1, 4], '1145', '1325')]],
    ['FINA 4370', [sec('FINA 4370', [3], '1800', '2120')]],
    ['MKTG 3401', [sec('MKTG 3401', [2, 5], '0950', '1130'), sec('MKTG 3401', [1, 3, 4], '0800', '0905')]],
    ['FINA 4390', [sec('FINA 4390', [2, 5], '1145', '1325', { seatsOpen: 2 })]],
  ]);
  const service: ClassOpeningsService = {
    terms: async () => [],
    lookup: async (term, courses) => ({ term, termLabel: 'Spring 2027', source: 'BANNER', checkedAt: '2026-12-07T18:00:00Z', problem: null, courses: courses.map((course) => ({ course, title: null, offered: live.has(course), sections: live.get(course) ?? [] })) }),
    sectionsWithNupath: async (_t, code) => (code === 'ER' ? [sec('PHIL 1145', [1, 3, 4], '1030', '1135', { nupath: ['ER'] })] : []),
    addInstructors: async () => undefined,
  };
  const { audit, context } = sampleCtx();
  const res = await buildScheduleResponse({ term: '202730', prefs: readPrefs({ targetCredits: 16 }), include: [], exclude: [], fresh: false }, { audit, context, catalog, service });
  assert.equal(res.termLabel, 'Spring 2027');
  assert.ok(res.options.length >= 2);
  const best = res.options[0];
  assert.ok(best.courses.some((c) => c.course === 'STRT 4501'), 'the must-take course is in the best option');
  assert.ok(best.courses.every((c) => c.section.crn && c.section.meetings.length));
  assert.ok(res.candidates.some((c) => c.course === 'PHIL 1145' && c.source === 'NUPATH_SEARCH'));
  assert.ok(res.candidates.some((c) => c.outcome === 'NOT_OFFERED'));
});

/* ---------------------------------------------------------------- Banner prerequisites and restrictions */

// Trimmed from Banner's live popups (Spring 2027, CRNs 40989, 32510 and 31252).
const td = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join(' ')}</tr>`;
const prereqHtml = (rows: string[][]) => `<section aria-labelledby="preReqs"> <h3>Catalog Prerequisites</h3> <table class="basePreqTable"> <thead> <tr> <th>And/Or</th> <th></th> <th>Test</th> <th>Score</th> <th>Subject</th> <th>Course Number</th> <th>Level</th> <th>Grade</th> <th></th> </tr> </thead> <tbody> ${rows.map(td).join(' ')} </tbody> </table> </section>`;
const ARCH_1120_PREREQS = prereqHtml([['', '', '', '', 'Architecture', '1110', 'Undergraduate', 'D-', '']]);
const FINA_4460_PREREQS = prereqHtml([
  ['', '(', '', '', '', '', '', '', ''],
  ['', '(', '', '', 'Finance &amp; Insurance', '3301', 'Undergraduate', 'D-', ''],
  ['Or', '', '', '', 'Finance &amp; Insurance', '3303', 'Undergraduate', 'D-', ')'],
  ['And', '(', '', '', 'Data Science', '2000', 'Undergraduate', 'D-', ''],
  ['Or', '', '', '', 'Computer Science', '2000', 'Undergraduate', 'D-', ')'],
  ['', '', '', '', '', '', '', '', ')'],
  ['Or', '(', '', '', 'Finance &amp; Insurance', '4335', 'Undergraduate', 'D-', ''],
  ['Or', '', '', '', 'Finance &amp; Insurance', '4380', 'Undergraduate', 'D-', ')'],
]);
const NO_PREREQS = '<section aria-labelledby="preReqs"> <h3>Catalog Prerequisites</h3> No prerequisite information available. </section>';
const restrictionHtml = (groups: Array<[string, string[]]>) =>
  `<section aria-labelledby="restrictions"> <div class="infoicon"><span class="status-bold">Not all restrictions are applicable.</span></div> <br/> ${groups
    .map(([head, values]) => `<span class="status-bold">${head}</span><br/> ${values.map((v) => `<span class="detail-popup-indentation">${v}</span><br/>`).join(' ')} <br/>`)
    .join(' ')}</section>`;
const UG_ONLY = restrictionHtml([['Must be enrolled in one of the following Levels:', ['Undergraduate (UG)']]]);
const BIOE_ONLY = restrictionHtml([
  ['Must be enrolled in one of the following Levels:', ['Undergraduate (UG)']],
  ['Must be enrolled in one of the following Majors:', ['Bioengineering (BION)', 'Bioengineering/Biochemistry (BEBC)']],
]);
const BUSINESS_OK = restrictionHtml([['Must be enrolled in one of the following Majors:', ['AI/Business Administration (AIBA)', 'Business Administration (BUAD)']]]);
const SUBJECTS = parseBannerSubjects([
  { code: 'ARCH', description: 'Architecture' },
  { code: 'FINA', description: 'Finance &amp; Insurance' },
  { code: 'DS', description: 'Data Science' },
  { code: 'CS', description: 'Computer Science' },
]);

test('Banner popups: prerequisite tables become catalog wording; restrictions are read', () => {
  assert.equal(parseBannerPrerequisites(ARCH_1120_PREREQS, SUBJECTS), 'ARCH 1110 with a minimum grade of D-');
  assert.equal(
    parseBannerPrerequisites(FINA_4460_PREREQS, SUBJECTS),
    '((FINA 3301 with a minimum grade of D- or FINA 3303 with a minimum grade of D-) and (DS 2000 with a minimum grade of D- or CS 2000 with a minimum grade of D-)) or (FINA 4335 with a minimum grade of D- or FINA 4380 with a minimum grade of D-)',
  );
  assert.equal(parseBannerPrerequisites(NO_PREREQS, SUBJECTS), null);
  assert.equal(parseBannerPrerequisites(prereqHtml([['', '', '', '', 'Underwater Basketry', '1000', 'Undergraduate', 'D-', '']]), SUBJECTS), 'a course in underwater basketry');
  assert.deepEqual(parseBannerRestrictions(BIOE_ONLY).map((r) => [r.must, r.kind, r.values.length]), [[true, 'Levels', 1], [true, 'Majors', 2]]);

  const audit = sampleAudit();
  const records = auditPrereqRecords(audit);
  const spring = parseTerm('Spring 2027')!.sortKey;
  const programs = { programs: audit.header.majors, college: audit.header.college, standing: 'JUNIOR' as const };
  const arch = judgeSection({ prerequisites: parseBannerPrerequisites(ARCH_1120_PREREQS, SUBJECTS), restrictions: [] }, records, spring, programs);
  assert.equal(arch.prerequisites, 'NOT_SATISFIED');
  assert.deepEqual(arch.missing, ['ARCH 1110']);
  const fina = judgeSection({ prerequisites: parseBannerPrerequisites(FINA_4460_PREREQS, SUBJECTS), restrictions: [] }, records, spring, programs);
  assert.equal(fina.prerequisites, 'SATISFIED_PENDING_IN_PROGRESS', 'FINA 4335 is in progress in Fall 2026');
  assert.match(judgeSection({ prerequisites: null, restrictions: parseBannerRestrictions(BIOE_ONLY) }, records, spring, programs).restricted ?? '', /certain majors/);
  assert.equal(judgeSection({ prerequisites: null, restrictions: parseBannerRestrictions(BUSINESS_OK) }, records, spring, programs).restricted, null);
  assert.equal(judgeSection({ prerequisites: null, restrictions: parseBannerRestrictions(UG_ONLY) }, records, spring, programs).prerequisites, 'NONE');

  // ORGB 3201 (CRN 30323): a co-op first AND first-year writing. "Academic Writing - MMC" isn't in this
  // term's subject list; it must stay one clause inside its "or" group, not split the group.
  const orgb = parseBannerPrerequisites(
    prereqHtml([
      ['', '(', '', '', 'Business Administration', '4945', 'Undergraduate', 'S', ''],
      ['Or', '', '', '', 'Cooperative Education', '3945', 'Undergraduate', 'S', ')'],
      ['And', '(', '', '', 'English Writing', '1111', 'Undergraduate', 'C', ''],
      ['Or', '', '', '', 'Academic Writing - MMC', '201M', 'Undergraduate', 'C', ''],
      ['Or', '', '', '', 'English Writing', '1113', 'Undergraduate', 'C', ')'],
    ]),
    parseBannerSubjects([...['BUSN:Business Administration', 'COOP:Cooperative Education', 'ENGW:English Writing'].map((x) => ({ code: x.split(':')[0], description: x.split(':')[1] }))]),
  );
  assert.equal(orgb, '(BUSN 4945 or COOP 3945) and (ENGW 1111 with a minimum grade of C or ENGW 1113 with a minimum grade of C)');
  // ARTG 2252 (live): ARTG 1270 + 1271, or an "Art - MMC" course. The MMC alternative is left out, so a
  // student with neither is clearly not eligible instead of "check by hand".
  const artg = parseBannerPrerequisites(
    prereqHtml([
      ['', '(', '', '', 'Art - Design', '1270', 'Undergraduate', 'D-', ''],
      ['And', '', '', '', 'Art - Design', '1271', 'Undergraduate', 'D-', ')'],
      ['Or', '', '', '', 'Art - MMC', '119M', 'Undergraduate', 'D-', ''],
    ]),
    parseBannerSubjects([{ code: 'ARTG', description: 'Art - Design' }]),
  );
  assert.equal(artg, '(ARTG 1270 with a minimum grade of D- and ARTG 1271 with a minimum grade of D-)');
  assert.equal(judgeSection({ prerequisites: artg, restrictions: [] }, records, spring, programs).prerequisites, 'NOT_SATISFIED');
  // On its own (no alternative) an unknown subject stays a clause to check by hand.
  assert.equal(parseBannerPrerequisites(prereqHtml([['', '', '', '', 'Art - MMC', '119M', 'Undergraduate', 'D-', '']]), SUBJECTS), 'a course in art mmc');
  const sophomore = judgeSection({ prerequisites: orgb, restrictions: [] }, auditPrereqRecords(audit).filter((r) => r.code !== 'COOP 3945'), spring, programs);
  assert.equal(sophomore.prerequisites, 'NOT_SATISFIED');
  assert.deepEqual(sophomore.missing, ['One of: BUSN 4945 | COOP 3945'], 'only the co-op is missing; first-year writing is met');

  // GE 1501 is limited to the College of Engineering; ENGW 3304 to juniors and seniors.
  const engineering = parseBannerRestrictions(restrictionHtml([['Must be enrolled in one of the following Colleges:', ['College of Engineering (EN)']]]));
  assert.match(judgeSection({ prerequisites: null, restrictions: engineering }, records, spring, programs).restricted ?? '', /College of Engineering/);
  const business = parseBannerRestrictions(restrictionHtml([['Must be enrolled in one of the following Colleges:', ["D'Amore-McKim School of Business (BA)"]]]));
  assert.equal(judgeSection({ prerequisites: null, restrictions: business }, records, spring, programs).restricted, null);
  const upper = parseBannerRestrictions(restrictionHtml([['Must be enrolled in one of the following Classes:', ['Junior (JR)', 'Senior(SR)']]]));
  assert.equal(judgeSection({ prerequisites: null, restrictions: upper }, records, spring, programs).restricted, null);
  assert.match(judgeSection({ prerequisites: null, restrictions: upper }, records, spring, { ...programs, standing: 'SOPHOMORE' }).restricted ?? '', /Junior and Senior standing/);
});

test('Schedule response: courses Banner says the student cannot take are dropped and the options rebuilt', async () => {
  const live = new Map<string, LiveSection[]>([['STRT 4501', [sec('STRT 4501', [2, 5], '1335', '1515')]]]);
  const nupath = [
    sec('ARCH 1120', [2, 5], '0800', '0940', { nupath: ['EI'], credits: 4 }),
    sec('GAME 3800', [1, 4], '0800', '0940', { nupath: ['EI'] }),
    sec('PHIL 1145', [1, 4], '1030', '1135', { nupath: ['ER'] }),
    sec('PHIL 1145', [3], '1800', '2100', { nupath: ['ER'] }),
  ];
  const [arch, game, philA, philB] = nupath;
  const asked: string[] = [];
  const details = new Map<string, SectionDetails>([
    [arch.crn, { prerequisites: 'ARCH 1110 with a minimum grade of D-', restrictions: [] }],
    [game.crn, { prerequisites: null, restrictions: [] }],
    [philA.crn, { prerequisites: null, restrictions: parseBannerRestrictions(BIOE_ONLY) }],
    [philB.crn, { prerequisites: null, restrictions: parseBannerRestrictions(UG_ONLY) }],
  ]);
  const service: ClassOpeningsService = {
    terms: async () => [],
    lookup: async (term, courses) => ({ term, termLabel: 'Spring 2027', source: 'BANNER', checkedAt: '2026-12-07T18:00:00Z', problem: null, courses: courses.map((course) => ({ course, title: null, offered: live.has(course), sections: live.get(course) ?? [] })) }),
    sectionsWithNupath: async (_t, code) => nupath.filter((s) => s.nupath.includes(code)),
    addInstructors: async () => undefined,
    sectionDetails: async (_t, crns) => {
      asked.push(...crns);
      return new Map(crns.filter((c) => details.has(c)).map((c) => [c, details.get(c)!]));
    },
  };
  const { audit, context } = sampleCtx();
  const res = await buildScheduleResponse({ term: '202730', prefs: readPrefs({ targetCredits: 16 }), include: [], exclude: [], fresh: false }, { audit, context, catalog, service });
  const everyCourse = res.options.flatMap((o) => o.courses);
  assert.ok(!everyCourse.some((c) => c.course === 'ARCH 1120'), 'needs ARCH 1110, which the student does not have');
  const archView = res.candidates.find((c) => c.course === 'ARCH 1120')!;
  assert.equal(archView.outcome, 'NOT_ELIGIBLE');
  assert.match(archView.detail, /Needs ARCH 1110 first/);
  assert.ok(!everyCourse.some((c) => c.section.crn === philA.crn), 'a section limited to other majors is not used');
  const phil = everyCourse.find((c) => c.course === 'PHIL 1145');
  assert.ok(phil && phil.section.crn === philB.crn, 'the open section of the same course is used instead');
  const gameView = everyCourse.find((c) => c.course === 'GAME 3800');
  assert.ok(gameView && !gameView.checkPrerequisites, 'Banner lists no prerequisites, so no "check prerequisites" note');
  assert.ok(new Set(asked).size === asked.length, 'each section is asked about once');
});

/* ---------------------------------------------------------------- Husky Plan and time helpers */

const planned = (term: string, termCode: string, crn: string, course = 'FINA 4370'): PlannedTerm => ({
  term,
  termCode,
  optionLabel: 'Best for your degree',
  chosenAt: '2026-12-07T18:00:00.000Z',
  sections: [{ course, title: 'Financial Modeling', crn, credits: 4, meetings: [{ days: [3], start: 1080, end: 1280, where: 'Hayden Hall 321' }], instructor: null, campus: 'Boston', seatsWhenChosen: 7, waitlisted: false, countsToward: [{ id: 'R08.2', requirement: 'Finance Electives' }], nupath: [] }],
});

test('Husky Plan: validated, one schedule per term, sorted, and saved with the planning details', () => {
  const plan = sanitizeHuskyPlan([
    planned('Fall 2027', '202810', '11111'),
    planned('Spring 2027', '202730', '22222'),
    { ...planned('Spring 2027', '202730', '33333'), optionLabel: 'Fewest days on campus' },
    { term: 'Someday', termCode: 'x', sections: [] },
    { ...planned('Summer 1 2027', '202740', 'abc') },
  ]);
  assert.deepEqual(plan.map((t) => t.term), ['Spring 2027', 'Fall 2027']);
  assert.equal(plan[0].sections[0].crn, '33333', 'the later pick for a term replaces the earlier one');
  const next = withPlannedTerm(plan, planned('Spring 2027', '202730', '44444'));
  assert.equal(next.length, 2);
  assert.equal(next[0].sections[0].crn, '44444');
  assert.deepEqual([...planFillsByRequirement(next).keys()], ['R08.2']);
  const context = sanitizeStudentContext({ planningTerm: 'Spring 2027', huskyPlan: next }, null);
  assert.equal(context.huskyPlan?.length, 2);
});

test('Husky Plan drops courses that already show up on the audit', () => {
  const audit = sampleAudit();
  const taken = audit.courses.find((c) => c.countsTowardEarned)!.courseCode;
  const plan = [planned('Spring 2027', '202730', '22222', taken), planned('Fall 2027', '202810', '11111')];
  assert.deepEqual(activePlan(plan, audit).map((t) => t.term), ['Fall 2027']);
});

test('The term ribbon shows planned courses', () => {
  const { audit, context } = sampleCtx({ huskyPlan: [planned('Fall 2027', '202810', '22222')], coopTerms: [] });
  const ribbon = buildTimeline(audit!, context, new Date('2026-12-07T12:00:00Z'));
  const fall = ribbon.find((t) => t.label === 'Fall 2027')!;
  assert.equal(fall.kind, 'planned');
  assert.equal(fall.courses[0].code, 'FINA 4370');
  assert.equal(fall.credits, 4);
  assert.ok(ribbon.some((t) => t.label === 'Summer 1 2027' && t.kind === 'open'), 'open terms before a planned one still show');
});

test('Meeting times: overlaps, back-to-back classes and ranges across noon', () => {
  const a = { days: [1, 3] as Weekday[], start: 600, end: 700, where: null };
  assert.equal(meetingsOverlap(a, { days: [3], start: 650, end: 750, where: null }), true);
  assert.equal(meetingsOverlap(a, { days: [3], start: 700, end: 800, where: null }), false, 'back-to-back is fine');
  assert.equal(meetingsOverlap(a, { days: [2], start: 600, end: 700, where: null }), false);
  assert.equal(formatRange(705, 805), '11:45 am–1:25 pm');
  assert.equal(formatRange(840, 940), '2:00–3:40 pm');
});

/* ---------------------------------------------------------------- chat tool */

test('check_class_openings is offered to the chat without an audit', () => {
  const tool = classOpeningsTools.find((t) => t.definition.name === 'check_class_openings');
  assert.ok(tool);
  assert.equal(tool!.personal, false);
});
