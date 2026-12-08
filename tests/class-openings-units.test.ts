/**
 * Unit tests and edge cases for each Class openings module on its own: the Banner client, the
 * Banner and SearchNEU parsers, the live service, meeting-time helpers, request reading, candidate
 * picking and the scheduler's warnings. Everything runs offline against fake responses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog, sampleAudit } from './helpers';
import { BannerError, createBannerClient, type BannerClient } from '../src/features/class-openings/banner/client';
import { parseBannerSection, parseBannerTerms } from '../src/features/class-openings/banner/parse';
import { fetchSearchNeuCourse, SearchNeuError } from '../src/features/class-openings/searchneu';
import { bannerTermCode, createClassOpeningsService, defaultTerm } from '../src/features/class-openings/service';
import { readPrefs, readScheduleRequest } from '../src/features/class-openings/api';
import { buildCandidates, type Candidate, type RequirementSlot } from '../src/features/class-openings/candidates';
import { buildSchedules, type SchedulePrefs } from '../src/features/class-openings/scheduler';
import { seatStatus, type ClassTerm, type LiveSection } from '../src/features/class-openings/types';
import { daysUsed, formatClock, formatMeetings, idleMinutes, parseClock } from '../src/shared/schedule/time';
import type { Weekday } from '../src/shared/types/plan';

/* ---------------------------------------------------------------- helpers */

const BASE = 'https://banner.test/ssb';

/** A raw Banner search row with only the fields the parser reads. */
function bannerRow(course: string, crn: string, extra: Record<string, unknown> = {}) {
  const [subject, courseNumber] = course.split(' ');
  return {
    term: '202730',
    courseReferenceNumber: crn,
    subject,
    courseNumber,
    subjectCourse: `${subject}${courseNumber}`,
    courseTitle: `${course} title`,
    campusDescription: 'Boston',
    creditHourLow: 4,
    maximumEnrollment: 30,
    enrollment: 20,
    seatsAvailable: 10,
    waitCapacity: 0,
    waitCount: 0,
    waitAvailable: 0,
    faculty: [],
    meetingsFaculty: [{ meetingTime: { beginTime: '0950', endTime: '1130', tuesday: true, friday: true, buildingDescription: 'Dodge Hall', room: '050', meetingType: 'CLAS' } }],
    ...extra,
  };
}

interface FakeOptions {
  /** Rows returned for every search (paged by pageOffset / pageMaxSize). */
  rows?: unknown[];
  /** Reply for the search request, overriding the rows. */
  searchReply?: () => Response;
  delayMs?: number;
}

/** A fake Banner that hands every new session its own cookie and records what each request carried. */
function fakeBanner(opts: FakeOptions = {}) {
  let sessions = 0;
  const calls: Array<{ url: string; cookie: string | null }> = [];
  const inFlight = new Map<string, number>();
  let maxOverlapPerSession = 0;
  const fetchImpl = (async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    const cookie = init?.headers?.Cookie ?? null;
    calls.push({ url, cookie });
    if (url.includes('/term/search')) {
      sessions += 1;
      const headers = new Headers();
      headers.append('Set-Cookie', `JSESSIONID=S${sessions}; Path=/`);
      return new Response('{"fwdURL":"x"}', { headers });
    }
    if (url.includes('resetDataForm')) return new Response('true');
    if (url.includes('/searchResults/')) {
      const key = cookie ?? 'none';
      inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
      maxOverlapPerSession = Math.max(maxOverlapPerSession, inFlight.get(key) ?? 0);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      inFlight.set(key, (inFlight.get(key) ?? 1) - 1);
      if (opts.searchReply) return opts.searchReply();
      const q = new URL(url).searchParams;
      const offset = Number(q.get('pageOffset'));
      const size = Number(q.get('pageMaxSize'));
      const rows = opts.rows ?? [];
      return new Response(JSON.stringify({ success: true, totalCount: rows.length, data: rows.slice(offset, offset + size) }));
    }
    if (url.includes('getTerms')) return new Response('{"not":"a list"}');
    return new Response('missing', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls, sessions: () => sessions, maxOverlapPerSession: () => maxOverlapPerSession };
}

const client = (fetchImpl: typeof fetch, extra: Parameters<typeof createBannerClient>[0] = {}) => createBannerClient({ fetchImpl, baseUrl: BASE, minIntervalMs: 0, ...extra });

let crnSeq = 70000;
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
    waitCapacity: 10,
    waitTaken: 10 - waitOpen,
    instructor: null,
    nupath: [],
    meetings: [{ days, start: toMin(start), end: toMin(end), where: null }],
    ...extra,
    seatsOpen,
    waitOpen,
    status: extra.status ?? seatStatus(seatsOpen, waitOpen),
  };
}

const cand = (course: string, slots: string[], priority: number, extra: Partial<Candidate> = {}): Candidate => ({
  course,
  title: course,
  credits: 4,
  countsToward: slots.map((id) => ({ id, requirement: `Req ${id}` })),
  nupath: [],
  mustTake: false,
  eligibility: 'ELIGIBLE_NOW',
  checkPrerequisites: false,
  unlocks: [],
  source: 'AUDIT',
  priority,
  why: '',
  ...extra,
});

const slot = (id: string, needed: number): RequirementSlot => ({ id, requirement: `Req ${id}`, category: 'MAJOR', needed, nupath: null, knownOptions: 3 });
const PREFS: SchedulePrefs = { targetCredits: 16, earliestStart: null, latestEnd: null, daysOff: [], allowWaitlist: false, campuses: ['Boston'], includeOnline: false, maxOptions: 4 };

/* ---------------------------------------------------------------- Banner client */

test('Banner client: results over one page are fetched page by page and joined', async () => {
  const rows = Array.from({ length: 620 }, (_, i) => bannerRow('CS 1800', String(30000 + i)));
  const site = fakeBanner({ rows });
  const result = await client(site.fetchImpl).search('202730', { txt_subject: 'CS' });
  assert.equal(result.rows.length, 620);
  assert.equal(result.totalCount, 620);
  const pages = site.calls.filter((c) => c.url.includes('/searchResults/')).map((c) => new URL(c.url).searchParams.get('pageOffset'));
  assert.deepEqual(pages, ['0', '500']);
});

test('Banner client: maxRows stops paging early', async () => {
  const site = fakeBanner({ rows: Array.from({ length: 900 }, (_, i) => bannerRow('CS 1800', String(30000 + i))) });
  const result = await client(site.fetchImpl).search('202730', {}, { maxRows: 500 });
  assert.equal(result.rows.length, 500);
  assert.equal(site.calls.filter((c) => c.url.includes('/searchResults/')).length, 1);
});

test('Banner client: server errors, HTML pages and sign-in redirects get clear problems', async () => {
  const cases: Array<[() => Response, string]> = [
    [() => new Response('oops', { status: 500 }), 'HTTP_ERROR'],
    [() => new Response('<html>maintenance</html>', { status: 200 }), 'UNEXPECTED'],
    [() => new Response('', { status: 302, headers: { Location: '/login' } }), 'UNEXPECTED'],
  ];
  for (const [reply, problem] of cases) {
    const site = fakeBanner({ searchReply: reply });
    await assert.rejects(client(site.fetchImpl).search('202730', {}), (e: unknown) => e instanceof BannerError && e.problem === problem, problem);
  }
});

test('Banner client: a stopped request never reaches Banner', async () => {
  const site = fakeBanner();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(client(site.fetchImpl).search('202730', {}, { signal: controller.signal }), (e: unknown) => e instanceof BannerError && e.problem === 'STOPPED');
  assert.equal(site.calls.length, 0);
});

test('Banner client: a session is reused until it gets old', async () => {
  let clock = 0;
  const site = fakeBanner({ rows: [bannerRow('FINA 3301', '30332')] });
  const banner = client(site.fetchImpl, { now: () => clock, sessionTtlMs: 60_000 });
  await banner.search('202730', {});
  await banner.search('202730', {});
  assert.equal(site.sessions(), 1, 'same session for back-to-back searches');
  clock += 61_000;
  await banner.search('202730', {});
  assert.equal(site.sessions(), 2, 'a fresh session after the time limit');
  await banner.search('202710', {});
  assert.equal(site.sessions(), 3, 'each term gets its own session');
});

test('Banner client: parallel searches use at most two sessions, one request at a time each', async () => {
  const site = fakeBanner({ rows: [bannerRow('FINA 3301', '30332')], delayMs: 15 });
  const banner = client(site.fetchImpl, { maxSessions: 2 });
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => banner.search('202730', {})));
  assert.equal(results.length, 5);
  assert.equal(site.sessions(), 2);
  assert.equal(site.maxOverlapPerSession(), 1, 'a Banner session never runs two searches at once');
});

test('Banner client: a term list that is not a list is an error', async () => {
  await assert.rejects(client(fakeBanner().fetchImpl).terms(), (e: unknown) => e instanceof BannerError && e.problem === 'UNEXPECTED');
});

/* ---------------------------------------------------------------- parsers */

test('Banner parser: exam rows dropped, same-time rows merged, names decoded, fallbacks used', () => {
  const s = parseBannerSection(
    bannerRow('ENGW 3302', '34231', {
      courseTitle: 'Writing &amp; Rhetoric',
      creditHourLow: null,
      creditHourHigh: 2,
      seatsAvailable: undefined,
      maximumEnrollment: 19,
      enrollment: 15,
      faculty: [{ displayName: 'Second, Person', primaryIndicator: false }, { displayName: 'Main, Teacher', primaryIndicator: true }],
      meetingsFaculty: [
        { meetingTime: { beginTime: '0800', endTime: '0940', tuesday: true, buildingDescription: 'Forsyth Building', room: '238', meetingType: 'CLAS' } },
        { meetingTime: { beginTime: '0800', endTime: '0940', friday: true, buildingDescription: 'Forsyth Building', room: '238', meetingType: 'CLAS' } },
        { meetingTime: { beginTime: '1300', endTime: '1500', monday: true, meetingType: 'FNEX', meetingTypeDescription: 'Final Exam' } },
      ],
    }),
  )!;
  assert.equal(s.title, 'Writing & Rhetoric');
  assert.equal(s.credits, 2);
  assert.equal(s.seatsOpen, 4, 'capacity minus enrollment when seatsAvailable is missing');
  assert.equal(s.instructor, 'Main, Teacher');
  assert.deepEqual(s.meetings, [{ days: [2, 5], start: 480, end: 580, where: 'Forsyth Building 238' }]);
});

test('Banner parser: rows without a CRN or course are skipped; odd term lists give nothing', () => {
  assert.equal(parseBannerSection({ subject: 'FINA', courseNumber: '3301' }), null);
  assert.equal(parseBannerSection(null), null);
  assert.deepEqual(parseBannerTerms({}), []);
  assert.deepEqual(parseBannerTerms([{ code: 'abc', description: 'Spring 2027 Semester' }, { code: '202730' }]), []);
});

test('SearchNEU: missing course is "not offered", an array reply is read, bad data is an error', async () => {
  const course = { id: 9, name: 'Corporate Finance', subjectCode: 'FINA', courseNumber: '3301', minCredits: '4', nupathNames: ['Ethical Reasoning'] };
  const sections = [{ crn: '30332', faculty: 'Ai, Mengchao', campus: 'Boston', seatRemaining: 2, seatCapacity: 80, waitlistCapacity: 0, waitlistRemaining: 0, meetingTimes: [] }];
  const ok = (async (input: unknown) => new Response(JSON.stringify(String(input).includes('/sections') ? sections : [course]))) as typeof fetch;
  const offered = await fetchSearchNeuCourse('202730', 'FINA 3301', { fetchImpl: ok, baseUrl: 'https://sn.test' });
  assert.equal(offered.offered, true);
  assert.deepEqual(offered.sections[0].nupath, ['ER']);
  assert.equal(offered.sections[0].meetings[0].start, null, 'no meeting times means no set time');

  const missing = (async () => new Response('{"error":"not found"}', { status: 404 })) as typeof fetch;
  assert.equal((await fetchSearchNeuCourse('202730', 'FINA 9999', { fetchImpl: missing, baseUrl: 'https://sn.test' })).offered, false);

  const junk = (async () => new Response('<html>', { status: 200 })) as typeof fetch;
  await assert.rejects(fetchSearchNeuCourse('202730', 'FINA 3301', { fetchImpl: junk, baseUrl: 'https://sn.test' }), SearchNeuError);
});

/* ---------------------------------------------------------------- live service */

function brokenBanner(): BannerClient {
  return {
    requestCount: 0,
    terms: async () => {
      throw new BannerError('OFFLINE', 'down');
    },
    search: async () => {
      throw new BannerError('OFFLINE', 'down');
    },
    subjects: async () => {
      throw new BannerError('OFFLINE', 'down');
    },
    sectionDetails: async () => {
      throw new BannerError('OFFLINE', 'down');
    },
  };
}

const failingSearchNeu = (async () => {
  throw new TypeError('fetch failed');
}) as typeof fetch;

test('Service: with Banner and SearchNEU both down, a fresh lookup fails clearly', async () => {
  const service = createClassOpeningsService({ banner: brokenBanner(), searchNeuFetch: failingSearchNeu });
  await assert.rejects(service.lookup('202730', ['FINA 3301']), /Live class data isn't available/);
});

test('Service: with both down, the last numbers are used and labeled', async () => {
  let down = false;
  let clock = 0;
  const site = fakeBanner({ rows: [bannerRow('FINA 3301', '30332')] });
  const working = client(site.fetchImpl);
  const banner: BannerClient = {
    requestCount: 0,
    terms: () => working.terms(),
    search: (...args) => (down ? brokenBanner().search(...args) : working.search(...args)),
    subjects: (...args) => working.subjects(...args),
    sectionDetails: (...args) => working.sectionDetails(...args),
  };
  const service = createClassOpeningsService({ banner, searchNeuFetch: failingSearchNeu, now: () => clock });
  await service.lookup('202730', ['FINA 3301']);
  down = true;
  clock += 10 * 60_000;
  const stale = await service.lookup('202730', ['FINA 3301']);
  assert.equal(stale.courses[0].sections.length, 1);
  assert.match(stale.problem ?? '', /last numbers checked/);
  assert.equal(stale.checkedAt, new Date(0).toISOString(), 'the time shown is when the numbers were really read');
});

test('Service: Refresh skips the cache; course codes are cleaned up and repeats dropped', async () => {
  const site = fakeBanner({ rows: [bannerRow('FINA 3301', '30332')] });
  const service = createClassOpeningsService({ banner: client(site.fetchImpl) });
  const first = await service.lookup('202730', ['fina3301', 'FINA 3301', 'not a course']);
  assert.deepEqual(first.courses.map((c) => c.course), ['FINA 3301']);
  const searches = () => site.calls.filter((c) => c.url.includes('/searchResults/')).length;
  const before = searches();
  await service.lookup('202730', ['FINA 3301'], { fresh: true });
  assert.equal(searches(), before + 1);
});

test('Service: NUpath search sends the attribute, campus and open-only filters, and caches', async () => {
  const site = fakeBanner({ rows: [bannerRow('PHIL 1145', '41711', { sectionAttributes: [{ code: 'NCER' }] })] });
  const service = createClassOpeningsService({ banner: client(site.fetchImpl) });
  const found = await service.sectionsWithNupath('202730', 'ER', 'Boston');
  assert.deepEqual(found[0].nupath, ['ER']);
  const q = new URL(site.calls.find((c) => c.url.includes('/searchResults/'))!.url).searchParams;
  assert.equal(q.get('txt_attribute'), 'NCER');
  assert.equal(q.get('txt_campus'), 'BOS');
  assert.equal(q.get('chk_open_only'), 'true');
  const count = site.calls.length;
  await service.sectionsWithNupath('202730', 'ER', 'Boston');
  assert.equal(site.calls.length, count, 'second ask comes from the cache');
  await service.sectionsWithNupath('202730', 'ER', 'Mars');
  const last = new URL(site.calls.filter((c) => c.url.includes('/searchResults/')).at(-1)!.url).searchParams;
  assert.equal(last.get('txt_campus'), null, 'an unknown campus is not sent');
});

test('Service: instructor names fill only empty ones, and a SearchNEU failure changes nothing', async () => {
  const course = { id: 9, name: 'Corporate Finance', subjectCode: 'FINA', courseNumber: '3301' };
  const sections = [{ crn: '30332', faculty: 'Ai, Mengchao', campus: 'Boston', seatRemaining: 0, seatCapacity: 80 }, { crn: '40850', faculty: 'Someone, Else', campus: 'Boston' }];
  const searchNeuFetch = (async (input: unknown) => new Response(JSON.stringify(String(input).includes('/sections') ? sections : course))) as typeof fetch;
  const service = createClassOpeningsService({ banner: brokenBanner(), searchNeuFetch });
  const list = [sec('FINA 3301', [2], '0950', '1130', { crn: '30332' }), sec('FINA 3301', [3], '1145', '1325', { crn: '40850', instructor: 'Kept, Name' })];
  await service.addInstructors('202730', list);
  assert.equal(list[0].instructor, 'Ai, Mengchao');
  assert.equal(list[1].instructor, 'Kept, Name');

  const quiet = createClassOpeningsService({ banner: brokenBanner(), searchNeuFetch: failingSearchNeu });
  const other = [sec('ECON 1116', [2], '0800', '0940')];
  await quiet.addInstructors('202730', other);
  assert.equal(other[0].instructor, null);
});

test('Default term and term codes: past-only lists, empty lists, unknown seasons', () => {
  const past: ClassTerm[] = [{ code: '202630', label: 'Spring 2026', description: 'Spring 2026 Semester (View Only)', viewOnly: true }];
  assert.equal(defaultTerm(past, null, new Date('2026-12-07T12:00:00Z'))?.code, '202630');
  assert.equal(defaultTerm([], 'Spring 2027'), null);
  assert.equal(bannerTermCode(null), null);
});

/* ---------------------------------------------------------------- meeting times */

test('Clock and meeting helpers: bad times, midnight, noon, online-only, gaps', () => {
  assert.equal(parseClock('2460'), null);
  assert.equal(parseClock('abc'), null);
  assert.equal(parseClock(-5), null);
  assert.equal(parseClock('0000'), 0);
  assert.equal(parseClock(1325), 805);
  assert.equal(formatClock(0), '12:00 am');
  assert.equal(formatClock(720), '12:00 pm');
  assert.equal(formatMeetings([{ days: [], start: null, end: null, where: null }]), 'No set meeting time');
  const mon = [{ days: [1] as Weekday[], start: 540, end: 600, where: null }];
  const monLater = [{ days: [1] as Weekday[], start: 660, end: 720, where: null }];
  assert.equal(idleMinutes([mon, monLater]), 60);
  assert.deepEqual(daysUsed([mon, [{ days: [], start: null, end: null, where: null }]]), [1]);
});

/* ---------------------------------------------------------------- reading requests */

test('Schedule preferences are clamped to safe values', () => {
  const p = readPrefs({ targetCredits: 99, earliestStart: 5000, latestEnd: 'late', daysOff: [1, 2, 3, 4, 5], campus: 'Mars', includeOnline: 'yes' });
  assert.equal(p.targetCredits, 20);
  assert.equal(p.earliestStart, null);
  assert.equal(p.latestEnd, null);
  assert.deepEqual(p.daysOff, [], 'every weekday off would leave nothing, so it is ignored');
  assert.deepEqual(p.campuses, ['Boston']);
  assert.equal(p.includeOnline, false);
  assert.equal(readPrefs({ targetCredits: 1 }).targetCredits, 4);
  assert.equal(readPrefs({ targetCredits: Number.NaN }).targetCredits, 16);
  assert.deepEqual(readPrefs({ daysOff: [0, 6, '5', 5, 5] }).daysOff, [5]);
  assert.deepEqual(readPrefs(null).campuses, ['Boston']);
});

test('Schedule requests need a six-digit term; course lists are capped', () => {
  assert.equal(readScheduleRequest({ term: 'Spring 2027' }), null);
  assert.equal(readScheduleRequest({}), null);
  const req = readScheduleRequest({ term: '202730', include: Array.from({ length: 12 }, (_, i) => `FINA 4${i}00`), exclude: [1, 'MKTG 2301'] })!;
  assert.equal(req.include.length, 8);
  assert.deepEqual(req.exclude, ['MKTG 2301']);
  assert.equal(req.fresh, false);
});

/* ---------------------------------------------------------------- candidates */

test('Candidates: no audit and nothing added gives an empty list with a note', () => {
  const pool = buildCandidates(null, catalog, { termLabel: 'Spring 2027' });
  assert.equal(pool.candidates.length, 0);
  assert.match(pool.notes.join(' '), /No degree audit/);
});

test('Candidates: adding a course already taken is refused with a note; the limit is kept', () => {
  const audit = sampleAudit();
  const taken = audit.courses.find((c) => c.countsTowardEarned)!.courseCode;
  const pool = buildCandidates(audit, catalog, { termLabel: 'Spring 2027', include: [taken], limit: 5 });
  assert.ok(!pool.candidates.some((c) => c.course === taken));
  assert.match(pool.notes.join(' '), new RegExp(taken));
  assert.ok(pool.candidates.length <= 5 || pool.candidates.every((c) => c.mustTake || c.source === 'ADDED'));
});

/* ---------------------------------------------------------------- scheduler edges */

test('Scheduler: nothing to schedule is not an error', () => {
  const result = buildSchedules([], [], PREFS);
  assert.deepEqual(result.options, []);
  assert.deepEqual(result.courses, []);
});

test('Scheduler: part-time and overload warnings', () => {
  const short = buildSchedules([{ candidate: cand('AAAA 1000', ['A'], 40), sections: [sec('AAAA 1000', [1], '0900', '1000')] }], [slot('A', 1)], PREFS);
  assert.ok(short.options[0].warnings.some((w) => /below the 12 SH full-time minimum/.test(w)));

  const many = ['B1', 'B2', 'B3', 'B4', 'B5'].map((c, i) => ({ candidate: cand(`BBBB 10${i}0`, ['B'], 40 - i), sections: [sec(`BBBB 10${i}0`, [((i % 5) + 1) as Weekday], '0900', '1000')] }));
  const heavy = buildSchedules(many, [slot('B', 5)], { ...PREFS, targetCredits: 20 });
  assert.equal(heavy.options[0].credits, 20);
  assert.ok(heavy.options[0].warnings.some((w) => /over 18 SH/.test(w)));
});

test('Scheduler: waitlist, unchecked prerequisites and pending prerequisites are all warned about', () => {
  const inputs = [
    { candidate: cand('AAAA 1000', ['A'], 50, { checkPrerequisites: true }), sections: [sec('AAAA 1000', [1], '0900', '1000')] },
    { candidate: cand('BBBB 1000', ['B'], 40, { eligibility: 'ELIGIBLE_AFTER_IN_PROGRESS' }), sections: [sec('BBBB 1000', [2], '0900', '1000')] },
    { candidate: cand('CCCC 1000', ['C'], 30), sections: [sec('CCCC 1000', [3], '0900', '1000', { seatsOpen: 0, waitOpen: 2 })] },
  ];
  const result = buildSchedules(inputs, [slot('A', 1), slot('B', 1), slot('C', 1)], { ...PREFS, targetCredits: 12, allowWaitlist: true });
  const warnings = result.options[0].warnings.join('\n');
  assert.match(warnings, /AAAA 1000 weren't checked/);
  assert.match(warnings, /BBBB 1000 needs your current courses/);
  assert.match(warnings, /CCCC 1000 \(CRN \d+\) is full; you'd join a waitlist with 2 spots left/);
  assert.equal(result.options[0].stats.waitlisted, 1);
});

test('Scheduler: a course that fills no open requirement is never picked', () => {
  const inputs = [
    { candidate: cand('AAAA 1000', ['A'], 50), sections: [sec('AAAA 1000', [1], '0900', '1000')] },
    { candidate: cand('ZZZZ 1000', [], 99), sections: [sec('ZZZZ 1000', [2], '0900', '1000')] },
  ];
  const result = buildSchedules(inputs, [slot('A', 1)], PREFS);
  assert.ok(result.options.every((o) => !o.courses.some((c) => c.candidate.course === 'ZZZZ 1000')));
});

test('Scheduler: same inputs give the same options, and the option limit holds', () => {
  const inputs = [
    { candidate: cand('AAAA 1000', ['A'], 50), sections: [sec('AAAA 1000', [1, 3], '0900', '1040'), sec('AAAA 1000', [2, 4], '0900', '1040')] },
    { candidate: cand('BBBB 1000', ['B'], 45), sections: [sec('BBBB 1000', [1, 3], '1100', '1240'), sec('BBBB 1000', [5], '0900', '1200')] },
    { candidate: cand('CCCC 1000', ['B'], 44), sections: [sec('CCCC 1000', [2, 4], '1300', '1440')] },
    { candidate: cand('DDDD 1000', ['C'], 30), sections: [sec('DDDD 1000', [1, 3], '1500', '1640'), sec('DDDD 1000', [2, 4], '1500', '1640')] },
  ];
  const slots = [slot('A', 1), slot('B', 2), slot('C', 1)];
  const key = (r: ReturnType<typeof buildSchedules>) => r.options.map((o) => `${o.label}:${o.courses.map((c) => c.section.crn).join(',')}`).join(' | ');
  assert.equal(key(buildSchedules(inputs, slots, PREFS)), key(buildSchedules(inputs, slots, PREFS)));
  assert.equal(buildSchedules(inputs, slots, { ...PREFS, maxOptions: 1 }).options.length, 1);
});
