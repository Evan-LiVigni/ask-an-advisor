import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  isRejectedPage,
  parseCourseListings,
  parseDepartments,
  parseEffectiveDates,
  parseEquivalencyTable,
  parseInstitutions,
  parseNupathCell,
  selectedInstitution,
} from '../src/features/transfer-credit/database/parse';
import { createTransferDbClient, TransferDbError } from '../src/features/transfer-credit/database/client';
import { setSharedTransferClient, type LookupOptions } from '../src/features/transfer-credit/database/lookup';
import { mergeSchoolRecords, readSchoolRecord, storeDirs } from '../src/features/transfer-credit/database/store';
import { departmentFor, matchListing } from '../src/features/transfer-credit/courses';
import { findSchool, schoolsInGroup } from '../src/features/transfer-credit/schools';
import { checkTransferCredit, type CheckInput } from '../src/features/transfer-credit/service';
import { findTransferEquivalents } from '../src/features/transfer-credit/reverse';
import { buildAdvisorHandoff } from '../src/features/transfer-credit/handoff';
import { semesterHours } from '../src/features/transfer-credit/rules';
import { runTool } from '../src/features/chat/tool-registry';
import { verifyAnswer } from '../src/features/chat/grounding';
import type { WebSource } from '../src/shared/types/chat';
import { catalog, NOW, sampleAudit, sampleCtx } from './helpers';
import { departmentPage, fakeTransferSite, institutionsPage, REJECTED_PAGE, schoolPage } from './fixtures/transfer/pages';

type R = Record<string, any>;

/** Fresh, empty data and cache folders for one test. */
function sandbox() {
  const root = mkdtempSync(path.join(tmpdir(), 'aaa-transfer-'));
  const before = { data: process.env.TRANSFER_DATA_DIR, cache: process.env.TRANSFER_CACHE_DIR };
  process.env.TRANSFER_DATA_DIR = path.join(root, 'transfer-data');
  process.env.TRANSFER_CACHE_DIR = path.join(root, 'cache');
  return {
    root,
    cleanup() {
      for (const [k, v] of [['TRANSFER_DATA_DIR', before.data], ['TRANSFER_CACHE_DIR', before.cache]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function liveOptions(site = fakeTransferSite(), overrides: Partial<LookupOptions> = {}): LookupOptions {
  return { client: createTransferDbClient({ fetchImpl: site.fetchImpl, minIntervalMs: 0 }), now: NOW, maxAgeDays: 120, saveTo: 'cache', budget: { remaining: 20 }, ...overrides };
}

async function check(input: CheckInput, opts: LookupOptions = liveOptions(), audit = null as ReturnType<typeof sampleAudit> | null) {
  return checkTransferCredit(input, { audit, catalog, lookup: opts });
}

// ---------- reading the database's pages ----------
test('parse: institution list, school lists, and which school a page is about', () => {
  const institutions = parseInstitutions(institutionsPage());
  assert.ok(institutions.length >= 10);
  assert.deepEqual(institutions.find((i) => i.code === '011210'), { code: '011210', name: 'Bunker Hill Community College' });
  assert.equal(institutions.find((i) => i.code === '900568')?.name, 'Advanced Placement (admitted FL2026 & SP2027)');
  const school = schoolPage('011210');
  assert.deepEqual(selectedInstitution(school), { code: '011210', name: 'Bunker Hill Community College' });
  assert.deepEqual(parseDepartments(school), ['ACC', 'BIO', 'CSC', 'ECO', 'ENG', 'MAT', 'PSY']);
  assert.deepEqual(parseCourseListings(school)[0], { code: 'ACC101', title: 'Principles of Accounting I' });
  assert.equal(parseEquivalencyTable(school, 'ACC'), null, 'no table until a department is chosen');
  assert.deepEqual(parseDepartments(schoolPage('002130')), ['CAS AH', 'CAS EC']);
  assert.ok(isRejectedPage(REJECTED_PAGE));
});

test('parse: combinations, electives, NO TRANSFER, dates and NUpath', () => {
  const acc = parseEquivalencyTable(departmentPage('011210', 'ACC'), 'ACC')!;
  assert.equal(acc.length, 4);
  assert.deepEqual(acc[0].transferCourses, ['ACC101', 'ACC102']);
  assert.equal(acc[0].transferMode, 'ALL');
  assert.deepEqual(acc[0].neu[0], { code: 'ACCT 1201', title: 'Financl Accounting & Reporting', elective: false, noCredit: false, raw: 'ACCT1201 - Financl Accounting & Reporting' });
  assert.deepEqual(acc[0].effective, { raw: 'Fall 2022 to the present', from: 'Fall 2022', to: null, current: true });
  assert.equal(acc[1].neu[0].elective, true);
  assert.equal(acc[3].neu[0].noCredit, true);
  assert.equal(acc[3].effective.from, 'Summer Full 2015');

  const eco = parseEquivalencyTable(departmentPage('011210', 'ECO'), 'ECO')!;
  assert.ok(eco[0].nupath.includes('AD') && eco[0].nupath.includes('SI'));
  assert.deepEqual(eco[0].nuCore, ['Social Sciences 1']);

  const ap = parseEquivalencyTable(departmentPage('900568', 'AP'), 'AP')!;
  const bio = ap.find((r) => r.transferCourses[0] === 'BIOLOGY')!;
  assert.deepEqual(bio.neu.map((n) => n.code), ['BIOL 1111', 'BIOL 1112', 'BIOL 1113', 'BIOL 1114']);
  assert.deepEqual(bio.effective, { raw: '.', from: null, to: null, current: true });
  const world = ap.find((r) => r.transferMode === 'ANY')!;
  assert.deepEqual(world.transferCourses, ['WORLD HIST: MOD', 'WORLD HISTORY']);
  assert.equal(ap.find((r) => r.transferCourses[0] === 'AFRICAN AMER ST')!.nupath[0], 'DD');
  assert.equal(ap.find((r) => r.transferCourses[0] === 'AURAL SUBSCR')!.neu[0].noCredit, true);

  assert.deepEqual(parseNupathCell('NUpath 1st Yr Writing').codes, ['WF']);
  assert.deepEqual(parseNupathCell('NUpath Formal/Quant Reasoning and NUpath Ethical Reasoning').codes, ['FQ', 'ER']);
  assert.deepEqual(parseEffectiveDates('Spring 2016 to Fall 2020'), { raw: 'Spring 2016 to Fall 2020', from: 'Spring 2016', to: 'Fall 2020', current: false });
});

// ---------- talking to the site ----------
test('client: posts the same form fields as the page, echoes cookies, and reports a firewall block', async () => {
  const seen: Array<{ body: string; cookie?: string; ua?: string }> = [];
  const fetchImpl = (async (_u: unknown, init?: { body?: unknown; headers?: Record<string, string> }) => {
    seen.push({ body: String(init?.body), cookie: init?.headers?.Cookie, ua: init?.headers?.['User-Agent'] });
    return new Response(departmentPage('011210', 'ECO'), { headers: { 'Set-Cookie': 'TS01=abc; Path=/' } });
  }) as typeof fetch;
  const client = createTransferDbClient({ fetchImpl, minIntervalMs: 0 });
  await client.post({ SiteEntered: 'TSeg', FICE: '011210', tseg: 'ECO', TransferCourse: '' });
  await client.post({ SiteEntered: 'FICE', FICE: '011210' });
  assert.equal(seen[0].body, 'SiteEntered=TSeg&FICE=011210&tseg=ECO&TransferCourse=');
  assert.equal(seen[0].cookie, undefined);
  assert.equal(seen[1].cookie, 'TS01=abc');
  assert.match(seen[0].ua ?? '', /AskAnAdvisor/);
  assert.equal(client.requestCount, 2);

  const blocked = createTransferDbClient({ fetchImpl: fakeTransferSite({ reject: true }).fetchImpl, minIntervalMs: 0 });
  await assert.rejects(blocked.post({ SiteEntered: 'True' }), (e: unknown) => e instanceof TransferDbError && e.problem === 'BLOCKED');
  const down = createTransferDbClient({ fetchImpl: fakeTransferSite({ down: true }).fetchImpl, minIntervalMs: 0 });
  await assert.rejects(down.post({ SiteEntered: 'True' }), (e: unknown) => e instanceof TransferDbError && e.problem === 'OFFLINE');
});

test('client: waits between requests so the site is never hammered', async () => {
  const site = fakeTransferSite();
  const client = createTransferDbClient({ fetchImpl: site.fetchImpl, minIntervalMs: 60 });
  const start = Date.now();
  await Promise.all([client.post({ SiteEntered: 'True' }), client.post({ SiteEntered: 'True' }), client.post({ SiteEntered: 'True' })]);
  assert.ok(Date.now() - start >= 110, `three requests took ${Date.now() - start} ms`);
});

// ---------- finding schools and courses ----------
test('matching: schools by name, nickname and exam board; courses by code, suffix and exam name', () => {
  const institutions = parseInstitutions(institutionsPage());
  assert.equal(findSchool('Bunker Hill', institutions).match?.code, '011210');
  assert.equal(findSchool('bhcc', institutions).match?.code, '011210');
  assert.equal(findSchool('Baruch', institutions).match?.code, '007273');
  assert.equal(findSchool('BMCC', institutions).match?.code, '002691');
  assert.equal(findSchool('AP', institutions).match?.code, '900568');
  assert.equal(findSchool('IB', institutions).match?.code, 'F00000');
  const middlesex = findSchool('Middlesex Community College', institutions);
  assert.equal(middlesex.match, null);
  assert.equal(middlesex.candidates.length, 2);
  assert.equal(findSchool('Hogwarts School', institutions).match, null);
  assert.deepEqual(schoolsInGroup('cuny', institutions).map((s) => s.code).sort(), ['002689', '002691', '002694', '007273']);

  const bh = parseCourseListings(schoolPage('011210'));
  assert.equal(matchListing('eco 201', bh).match?.code, 'ECO201');
  assert.equal(matchListing('ECO-201', bh).match?.code, 'ECO201');
  assert.equal(matchListing('EC101', parseCourseListings(schoolPage('002130'))).match?.code, 'CAS EC101');
  const ap = parseCourseListings(schoolPage('900568'));
  assert.equal(matchListing('AP Calc AB', ap).match?.code, 'CALCULUS AB');
  assert.equal(matchListing('Biology', ap).match?.code, 'BIOLOGY');
  assert.equal(matchListing('micro', ap).match?.code, 'ECON-MIC');
  assert.equal(matchListing('world history', ap).match?.code, 'WORLD HISTORY');
  assert.equal(matchListing('African American Studies', ap).match?.code, 'AFRICAN AMER ST');
  assert.equal(matchListing('Principles of Accounting', bh).match, null, 'two courses share that title: ask which');
  assert.equal(matchListing('Principles of Accounting', bh).candidates.length, 2);
  assert.equal(departmentFor('ACC 2101', ['ACC', 'ECO']), 'ACC');
  assert.equal(departmentFor('CAS EC101', ['CAS AH', 'CAS EC']), 'CAS EC');
  assert.equal(departmentFor('BIOLOGY', ['AAA', 'AP', 'CALC']), null);
});

// ---------- the rules (the README's three tests first) ----------
test('rules: a C passes, a C- fails, an unknown school needs Registrar review', async () => {
  const box = sandbox();
  try {
    const c = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO 201', grade: 'C', term: 'Summer 1 2026' }], situation: 'COMPLETED' });
    assert.equal(c.results[0].verdict, 'LIKELY_TRANSFERS');
    assert.equal(c.results[0].equivalent?.neu[0].course, 'ECON 1115');
    assert.equal(c.needs_person, false);
    assert.ok(c.results[0].rules.includes('T11'), 'current students are reminded about prior approval');

    const cMinus = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201', grade: 'C-', term: 'Summer 1 2026' }] });
    assert.equal(cMinus.results[0].verdict, 'NOT_ELIGIBLE');
    assert.match(cMinus.results[0].reasons.join(' '), /below the C-or-better minimum/);

    const unknown = await check({ school: 'Hogwarts School of Witchcraft', courses: [{ course: 'POT 101', grade: 'A' }] });
    assert.equal(unknown.results[0].verdict, 'SCHOOL_NOT_FOUND');
    assert.equal(unknown.needs_person, true);
    assert.match(unknown.advisor_handoff?.body ?? '', /Hogwarts/);
  } finally {
    box.cleanup();
  }
});

test('rules: pass/fail, NO TRANSFER, not yet reviewed, combinations and electives', async () => {
  const box = sandbox();
  try {
    const pf = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201', grade: 'P' }] });
    assert.equal(pf.results[0].verdict, 'NOT_ELIGIBLE');
    assert.match(pf.results[0].reasons.join(' '), /pass\/fail/);

    const tax = await check({ school: 'Bunker Hill', courses: [{ course: 'ACC203' }] });
    assert.equal(tax.results[0].verdict, 'DOES_NOT_TRANSFER');

    const unlisted = await check({ school: 'Bunker Hill', courses: [{ course: 'ACC999' }] });
    assert.equal(unlisted.results[0].verdict, 'NOT_YET_REVIEWED');
    assert.equal(unlisted.needs_person, true);
    assert.match(unlisted.advisor_handoff!.body, /syllabus/);

    const alone = await check({ school: 'Bunker Hill', courses: [{ course: 'ACC101' }] });
    assert.equal(alone.results[0].verdict, 'LIKELY_ELECTIVE_ONLY');
    assert.equal(alone.results[0].equivalent?.neu[0].course, 'ACCT 1990');
    assert.match(alone.results[0].alternatives[0].note, /Taken together with ACC102, these transfer as ACCT 1201/);

    const both = await check({ school: 'Bunker Hill', courses: [{ course: 'ACC101' }, { course: 'ACC102' }] });
    assert.equal(both.results[0].verdict, 'LIKELY_TRANSFERS');
    assert.equal(both.results[0].equivalent?.neu[0].course, 'ACCT 1201');
    assert.deepEqual(both.results[0].equivalent?.together_with, ['ACC102']);
  } finally {
    box.cleanup();
  }
});

test('rules: AP and IB scores, course age, ended equivalencies, quarter hours', async () => {
  const box = sandbox();
  try {
    const ap3 = await check({ school: 'AP', courses: [{ course: 'Biology', score: 3 }] });
    assert.equal(ap3.situation, 'EXAM');
    assert.equal(ap3.results[0].verdict, 'NOT_ELIGIBLE');
    const ap5 = await check({ school: 'AP', courses: [{ course: 'Biology', score: 5 }] });
    assert.equal(ap5.results[0].verdict, 'LIKELY_TRANSFERS');
    assert.equal(ap5.results[0].equivalent?.neu.length, 4);
    const noScore = await check({ school: 'AP', courses: [{ course: 'AP Calc AB' }] });
    assert.equal(noScore.results[0].confidence, 'MEDIUM');
    assert.match(noScore.results[0].reasons.join(' '), /score of 4 or 5/);
    const noCredit = await check({ school: 'AP', courses: [{ course: 'AURAL SUBSCR', score: 5 }] });
    assert.equal(noCredit.results[0].verdict, 'DOES_NOT_TRANSFER');

    const sl = await check({ school: 'IB', courses: [{ course: 'Biology', score: 7, level: 'SL' }] });
    assert.equal(sl.results[0].verdict, 'NOT_ELIGIBLE');
    const hl4 = await check({ school: 'IB', courses: [{ course: 'Biology', score: 4, level: 'HL' }] });
    assert.equal(hl4.results[0].verdict, 'NOT_ELIGIBLE');
    const hl6 = await check({ school: 'IB', courses: [{ course: 'Biology', score: 6, level: 'HL' }] });
    assert.equal(hl6.results[0].verdict, 'LIKELY_TRANSFERS');

    const old = await check({ school: 'Bunker Hill', courses: [{ course: 'MAT181', grade: 'A', term: 'Fall 2019' }], situation: 'INCOMING' });
    assert.equal(old.results[0].verdict, 'NOT_ELIGIBLE');
    assert.match(old.results[0].reasons.join(' '), /math and science courses older than 5 years/);
    const ended = await check({ school: 'Bunker Hill', courses: [{ course: 'MAT181', term: 'Summer 1 2027' }] });
    assert.equal(ended.results[0].verdict, 'NEEDS_REVIEW');
    assert.equal(ended.needs_person, true);

    assert.equal(semesterHours(4.5, 'QUARTER'), 3);
    const quarter = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201', grade: 'B', term: 'Summer 1 2026', credits: 4.5, creditSystem: 'QUARTER' }] });
    assert.equal(quarter.results[0].credits.semester_hours, 3);
  } finally {
    box.cleanup();
  }
});

// ---------- the student's audit ----------
test('audit impact: duplicates, open requirements, open NUpath, and transfer room', async () => {
  const box = sandbox();
  try {
    const audit = sampleAudit();
    const dup = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201', grade: 'A', term: 'Summer 1 2026' }] }, liveOptions(), audit);
    const dupImpact = dup.results[0].impact!;
    assert.equal(dupImpact.already_on_audit[0].course, 'ECON 1115');
    assert.equal(dupImpact.could_fill.length, 0);
    assert.match(dupImpact.notes[0], /already have ECON 1115/);
    assert.equal(dup.results[0].confidence, 'MEDIUM');

    const fin = await check({ school: 'Example State University', courses: [{ course: 'FIN 410', grade: 'B+', term: 'Summer 1 2026', credits: 3 }] }, liveOptions(), audit);
    const finImpact = fin.results[0].impact!;
    assert.deepEqual(finImpact.could_fill.map((f) => f.id), ['R08.2', 'R09.3']);
    assert.equal(finImpact.credits.transfer_sh_on_audit, 16);
    assert.equal(finImpact.credits.room_before_80_sh_cap, 64);
    assert.ok(finImpact.notes.some((n) => /receive 3 SH, not the 4 SH/.test(n)), finImpact.notes.join(' | '));

    const dd = await check({ school: 'AP', courses: [{ course: 'African American Studies', score: 4 }] }, liveOptions(), audit);
    const ddImpact = dd.results[0].impact!;
    assert.deepEqual(ddImpact.nupath.fills_open, ['DD']);
    assert.deepEqual(ddImpact.could_fill.map((f) => f.id), ['R04.7']);
    assert.deepEqual(ddImpact.nupath.transfer_attributes_used, ['FQ']);
    assert.equal(ddImpact.nupath.transfer_attribute_room, 4);
  } finally {
    box.cleanup();
  }
});

test('audit impact: unread NUpath is not called open, and a duplicate lists no NUpath', async () => {
  const box = sandbox();
  try {
    const audit = sampleAudit();
    audit.nupath = audit.nupath.map((n) => ({ ...n, status: 'NOT_FOUND' as const }));
    const unread = await check({ school: 'AP', courses: [{ course: 'African American Studies', score: 4 }] }, liveOptions(), audit);
    const impact = unread.results[0].impact!;
    assert.deepEqual(impact.nupath.fills_open, []);
    assert.ok(impact.notes.some((n) => /NUpath section wasn't read/.test(n)), impact.notes.join(' | '));

    const dup = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201', grade: 'A', term: 'Summer 1 2026' }] }, liveOptions(), sampleAudit());
    assert.deepEqual(dup.results[0].impact!.nupath.fills_open, []);

    const low = sampleAudit();
    low.parseReport = { ...low.parseReport, confidence: 'LOW' };
    const lowRead = await check({ school: 'Example State University', courses: [{ course: 'FIN 410', grade: 'B' }] }, liveOptions(), low);
    assert.ok(lowRead.results[0].impact!.notes.some((n) => /only partly read/.test(n)));
  } finally {
    box.cleanup();
  }
});

// ---------- saved copies and the live site ----------
test('lookup: saves what it reads, answers offline from the saved copy, and refreshes stale copies', async () => {
  const box = sandbox();
  try {
    const site = fakeTransferSite();
    await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201' }] }, liveOptions(site));
    assert.deepEqual(site.requests.map((r) => r.SiteEntered), ['True', 'FICE', 'TSeg']);
    assert.equal(site.requests[2].tseg, 'ECO');
    assert.ok(existsSync(path.join(storeDirs().cache, 'schools', '011210.json')));

    const again = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO 202' }] }, liveOptions(site));
    assert.equal(site.requests.length, 3, 'the same department is not read twice');
    assert.equal(again.results[0].equivalent?.neu[0].course, 'ECON 1116');

    const offline = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201' }] }, { ...liveOptions(site), client: null });
    assert.equal(offline.results[0].verdict, 'LIKELY_TRANSFERS');
    assert.equal(offline.source.live, false);

    const later = new Date('2027-08-01T12:00:00Z');
    await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201' }] }, liveOptions(site, { now: later }));
    assert.ok(site.requests.length > 3, 'copies older than 120 days are re-read');

    const blocked = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201' }] }, liveOptions(fakeTransferSite({ reject: true }), { now: new Date('2028-06-01T12:00:00Z') }));
    assert.equal(blocked.results[0].verdict, 'LIKELY_TRANSFERS', 'a stale saved copy beats no answer');
    assert.equal(blocked.source.stale, true);
  } finally {
    box.cleanup();
  }
});

test('lookup: a firewall block with nothing saved is reported, not guessed', async () => {
  const box = sandbox();
  try {
    const r = await check({ school: 'Bunker Hill', courses: [{ course: 'ECO201', grade: 'B' }] }, liveOptions(fakeTransferSite({ reject: true })));
    assert.equal(r.results[0].verdict, 'COULD_NOT_CHECK');
    assert.equal(r.problem?.problem, 'BLOCKED');
    assert.equal(r.needs_person, true);
    assert.match(r.advisor_handoff!.body, /couldn't reach the Transfer Equivalency Database/);
  } finally {
    box.cleanup();
  }
});

test('store: the newer copy of each department wins when the shared folder and cache disagree', () => {
  const base = { version: 1 as const, code: '011210', name: 'Bunker Hill Community College', source: '', departments: ['ACC', 'ECO'], courses: [] };
  const row = (dept: string, neu: string) => ({ department: dept, transferCourses: ['X'], transferMode: 'ALL' as const, neu: [{ code: neu, title: null, elective: false, noCredit: false, raw: neu }], effective: { raw: '.', from: null, to: null, current: true }, nuCore: [], nupath: [], nupathLabels: [] });
  const shared = { ...base, listedOn: '2026-09-01', departmentsRead: { ACC: '2026-09-01', ECO: '2026-12-01' }, rows: [row('ACC', 'ACCT 1990'), row('ECO', 'ECON 1115')] };
  const cache = { ...base, listedOn: '2026-11-01', departmentsRead: { ACC: '2026-11-01', ECO: '2026-10-01' }, rows: [row('ACC', 'ACCT 1201'), row('ECO', 'ECON 9999')] };
  const merged = mergeSchoolRecords(shared, cache)!;
  assert.equal(merged.listedOn, '2026-11-01');
  assert.deepEqual(merged.rows.map((r) => r.neu[0].code).sort(), ['ACCT 1201', 'ECON 1115']);
});

// ---------- reverse search ----------
test('reverse search: only named schools, capped, best match first, and asks for schools when none are named', async () => {
  const box = sandbox();
  try {
    const none = await findTransferEquivalents({ neuCourse: 'ACCT 1201' }, { audit: null, catalog, lookup: liveOptions() });
    assert.equal(none.ok, false);
    assert.match(none.note, /never scans every school/);

    const two = await findTransferEquivalents({ schools: ['Baruch', 'Bunker Hill'], neuCourse: 'ACCT 1201' }, { audit: null, catalog, lookup: liveOptions() });
    assert.equal(two.ok, true);
    assert.deepEqual(two.matches.map((m) => `${m.school_code} ${m.transfer_side}`), ['007273 ACC 2101', '011210 ACC101 and ACC102']);
    assert.equal(two.searched.length, 2);

    const group = await findTransferEquivalents({ group: 'cuny', neuCourse: 'ACCT 1201', limit: 1 }, { audit: null, catalog, lookup: liveOptions() });
    assert.equal(group.matches.length, 1);
    assert.ok(group.searched.length <= 20);

    const req = await findTransferEquivalents({ schools: ['Example State University'], requirementId: 'R09.3' }, { audit: sampleAudit(), catalog, lookup: liveOptions() });
    assert.equal(req.matches[0].neu[0].course, 'FINA 4340');
    assert.match(req.looking_for ?? '', /Fintech Electives/);

    const wd = await findTransferEquivalents({ schools: ['Bunker Hill'], nupath: 'WD' }, { audit: null, catalog, lookup: liveOptions() });
    assert.equal(wd.ok, false);
    assert.match(wd.error ?? '', /can't be met with transfer credit/);
  } finally {
    box.cleanup();
  }
});

// ---------- hand-off to an advisor ----------
test('hand-off: a ready-to-send email with the scenario, the database entry, questions and chat context', async () => {
  const box = sandbox();
  try {
    const r = await check({ school: 'Bunker Hill', courses: [{ course: 'ACC999', term: 'Summer 1 2027' }], chatQuestions: ['Will my summer accounting class count?'] });
    const email = r.advisor_handoff!;
    assert.match(email.subject, /ACC999 at Bunker Hill Community College/);
    assert.match(email.body, /planning to take a course at Bunker Hill/);
    assert.match(email.body, /Not listed in the Transfer Equivalency Database/);
    assert.match(email.body, /prior approval/);
    assert.match(email.body, /"Will my summer accounting class count\?"/);
    assert.doesNotMatch(email.body, /NUID|\[T\d+\]/);

    const direct = buildAdvisorHandoff({ situation: 'EXAM', schoolName: 'Advanced Placement', courses: [], checkedOn: null });
    assert.match(direct.body, /score report/);
  } finally {
    box.cleanup();
  }
});

// ---------- the chat tools ----------
test('tools: check_transfer_credit cites the database as a source, flags the Registrar, and passes grounding', async () => {
  const box = sandbox();
  const site = fakeTransferSite();
  setSharedTransferClient(createTransferDbClient({ fetchImpl: site.fetchImpl, minIntervalMs: 0 }));
  try {
    const webSources: WebSource[] = [];
    const ctx = { ...sampleCtx(), webSources };
    const out = await runTool('check_transfer_credit', { school: 'Bunker Hill', courses: [{ course: 'ECO 201', grade: 'B+', term: 'Summer 1 2026' }] }, ctx);
    assert.equal(out.ok, true);
    assert.equal(out.escalations[0].id, 'TRANSFER_CREDIT');
    assert.match(out.summary, /ECO201 → ECON 1115: likely transfers/);
    const result = out.result as R;
    assert.equal(result.source.src, 1);
    assert.equal(webSources[0].site, 'ugadmissions.northeastern.edu');
    assert.match(result.note, /\[src:1\]/);
    assert.ok(result.rules.some((r: R) => r.id === 'T3'));
    const answer = 'ECO 201 at Bunker Hill is on file as **ECON 1115** [src:1], and your B+ meets the C-or-better rule.';
    const v = verifyAnswer(answer, { audit: ctx.audit, catalog, toolResults: [out.result], userText: '', webSources });
    assert.deepEqual(v.courseCodes.unverified, []);
    assert.deepEqual(v.sources.invalid, []);

    const ambiguous = await runTool('check_transfer_credit', { school: 'Middlesex Community College', courses: [{ course: 'ENG101' }] }, ctx);
    assert.equal((ambiguous.result as R).school_candidates.length, 2);

    assert.equal((await runTool('check_transfer_credit', { school: '', courses: [] }, ctx)).ok, false);

    const find = await runTool('find_transfer_equivalents', { schools: ['Baruch'], neu_course: 'ACCT 1201' }, ctx);
    assert.equal(find.ok, true);
    assert.equal((find.result as R).matches[0].transfer_side, 'ACC 2101');
    assert.ok((find.result as R).matches[0].src >= 1);
  } finally {
    setSharedTransferClient(null);
    box.cleanup();
  }
});

test('importer output: a downloaded school is plain JSON the team can commit', async () => {
  const box = sandbox();
  try {
    const { downloadSchool } = await import('../src/features/transfer-credit/database/lookup');
    const progress: number[] = [];
    const res = await downloadSchool({ code: '007273', name: 'CUNY Baruch College' }, liveOptions(fakeTransferSite(), { saveTo: 'data' }), (p) => progress.push(p.done));
    assert.equal(res.problem, null);
    assert.equal(res.read, 4);
    const file = path.join(storeDirs().data, 'schools', '007273.json');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.departmentsRead.ACC, '2026-12-01');
    assert.equal(readSchoolRecord('007273')?.rows.length, 3);
    assert.deepEqual(progress, [0, 1, 2, 3, 4]);
  } finally {
    box.cleanup();
  }
});
