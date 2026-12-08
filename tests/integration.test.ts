/**
 * Integration tests: modules working together the way the app uses them.
 *
 *   degree audit → candidates → live sections → schedules → Husky Plan → term ribbon, next term's
 *   candidates and prerequisite checks; the Husky Plan through the encrypted account store and a
 *   fresh audit upload; and the advisor chat calling check_class_openings and checking its answer
 *   against the plan.
 *
 * Live data is faked; nothing here touches the network.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { catalog, NOW, sampleAudit, sampleCtx } from './helpers';
import { SAMPLE_AUDIT_TEXT, SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import { parseAuditText } from '../src/features/degree-audit/parser';
import { compareAuditToCatalog } from '../src/features/degree-audit/catalog-comparison';
import { buildScheduleResponse, readPrefs, type ScheduleOptionView, type ScheduleResponse } from '../src/features/class-openings/api';
import { buildCandidates, planRecords } from '../src/features/class-openings/candidates';
import { SERVICE_VERSION, type ClassOpeningsService } from '../src/features/class-openings/service';
import { seatStatus, type LiveSection } from '../src/features/class-openings/types';
import { toolsForMode, runTool } from '../src/features/chat/tool-registry';
import { verifyAnswer } from '../src/features/chat/grounding';
import { citationLabels, linkCitations } from '../src/features/chat/citations';
import { buildSystemPrompt } from '../src/features/chat/prompt';
import { runAdvisorTurn } from '../src/features/chat/engine';
import { setWhatIf } from '../src/features/change-major/what-if-store';
import { SAMPLE_WHAT_IF_TEXT } from '../src/features/change-major/sample-what-if';
import { activePlan, carryPlanForward, planFillsByRequirement, planNupath, withPlannedTerm } from '../src/shared/schedule/husky-plan';
import { sanitizeStudentContext } from '../src/shared/student-context';
import { buildTimeline } from '../src/shared/timeline';
import type { AnthropicLike, LlmMessage, LlmStream } from '../src/shared/llm/llm';
import type { StreamEvent, WebSource } from '../src/shared/types/chat';
import type { NUpathCode, StudentContext } from '../src/shared/types/audit';
import type { PlannedTerm, Weekday } from '../src/shared/types/plan';

/* ---------------------------------------------------------------- shared fakes */

let crnSeq = 90000;
function sec(course: string, days: Weekday[], start: string, end: string, extra: Partial<LiveSection> = {}): LiveSection {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(2));
  const seatsOpen = extra.seatsOpen ?? 12;
  const waitOpen = extra.waitOpen ?? 0;
  return {
    term: '202810',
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
    meetings: [{ days, start: toMin(start), end: toMin(end), where: 'Dodge Hall 050' }],
    ...extra,
    seatsOpen,
    waitOpen,
    status: extra.status ?? seatStatus(seatsOpen, waitOpen),
  };
}

/** Live sections for Fall 2027 that a Finance/Marketing student might use. */
const LIVE = new Map<string, LiveSection[]>([
  ['STRT 4501', [sec('STRT 4501', [2, 5], '1335', '1515'), sec('STRT 4501', [1, 4], '0950', '1130')]],
  ['FINA 2730', [sec('FINA 2730', [1, 4], '1145', '1325')]],
  ['FINA 4370', [sec('FINA 4370', [3], '1800', '2120')]],
  ['FINA 4390', [sec('FINA 4390', [2, 5], '1145', '1325', { seatsOpen: 2 })]],
  ['MKTG 3401', [sec('MKTG 3401', [2, 5], '0950', '1130'), sec('MKTG 3401', [1, 3, 4], '0800', '0905')]],
  ['MKTG 2301', [sec('MKTG 2301', [2, 5], '0800', '0940', { seatsOpen: 0, waitOpen: 0 })]],
]);

function fakeService(opts: { nupath?: Partial<Record<NUpathCode, LiveSection[]>>; failNupath?: boolean; source?: 'BANNER' | 'SEARCHNEU' } = {}): ClassOpeningsService & { lookups: string[][] } {
  const lookups: string[][] = [];
  return {
    lookups,
    terms: async () => [{ code: '202810', label: 'Fall 2027', description: 'Fall 2027 Semester', viewOnly: false }],
    lookup: async (term, courses) => {
      lookups.push(courses);
      return {
        term,
        termLabel: 'Fall 2027',
        source: opts.source ?? 'BANNER',
        checkedAt: '2026-12-07T18:00:00.000Z',
        problem: opts.source === 'SEARCHNEU' ? "Northeastern's class search didn't answer, so these numbers come from SearchNEU." : null,
        courses: courses.map((course) => ({ course, title: LIVE.get(course)?.[0]?.title ?? null, offered: LIVE.has(course), sections: LIVE.get(course) ?? [] })),
      };
    },
    sectionsWithNupath: async (_term, code) => {
      if (opts.failNupath) throw new Error('Banner timed out');
      return opts.nupath?.[code] ?? [];
    },
    addInstructors: async (_term, sections) => {
      for (const s of sections) s.instructor ??= 'Staff, Pat';
    },
  };
}

/** What the browser does when the student presses "Add to my Husky Plan". */
function toPlannedTerm(res: ScheduleResponse, option: ScheduleOptionView): PlannedTerm {
  return {
    term: res.termLabel,
    termCode: res.term,
    optionLabel: option.label,
    chosenAt: '2026-12-07T18:05:00.000Z',
    sections: option.courses.map((c) => ({
      course: c.course,
      title: c.title,
      crn: c.section.crn,
      credits: c.credits,
      meetings: c.section.meetings,
      instructor: c.section.instructor,
      campus: c.section.campus,
      seatsWhenChosen: c.section.seatsOpen,
      waitlisted: c.section.status !== 'OPEN',
      countsToward: c.fills,
      nupath: c.nupath as NUpathCode[],
    })),
  };
}

const noCoop = (): StudentContext => ({ ...SAMPLE_STUDENT_CONTEXT, coopTerms: [], huskyPlan: [] });

async function buildFall2027(context: StudentContext, service = fakeService()) {
  return buildScheduleResponse({ term: '202810', prefs: readPrefs({ targetCredits: 16 }), include: [], exclude: [], fresh: false }, { audit: sampleAudit(), context, catalog, service });
}

/* ---------------------------------------------------------------- audit → schedule → Husky Plan → audit views */

test('Audit to Husky Plan: a picked schedule shows on the term ribbon, fills real requirements, and is saved as-is', async () => {
  const audit = sampleAudit();
  const res = await buildFall2027(noCoop());
  assert.ok(res.options.length >= 2, 'several options');
  const best = res.options[0];
  const plan = withPlannedTerm([], toPlannedTerm(res, best));

  // The PATCH /api/session route runs the plan through the same check the browser data gets.
  const saved = sanitizeStudentContext({ ...noCoop(), huskyPlan: plan }, audit);
  assert.deepEqual(saved.huskyPlan, plan, 'nothing is lost or changed on the way to the server');

  const fall = buildTimeline(audit, saved, NOW).find((t) => t.label === 'Fall 2027')!;
  assert.equal(fall.kind, 'planned');
  assert.deepEqual(fall.courses.map((c) => c.code).sort(), best.courses.map((c) => c.course).sort());
  assert.equal(fall.credits, best.credits);

  const auditIds = new Set(audit.requirements.flatMap((b) => [b.id, ...b.subRequirements.map((s) => s.id)]));
  const fills = planFillsByRequirement(activePlan(saved.huskyPlan, audit));
  assert.ok(fills.size > 0);
  for (const id of fills.keys()) assert.ok(auditIds.has(id), `${id} is a real requirement on the audit`);
});

test('Husky Plan feeds the next term: planned courses are not suggested again and covered requirements drop out', async () => {
  const audit = sampleAudit();
  const res = await buildFall2027(noCoop());
  const plan = withPlannedTerm([], toPlannedTerm(res, res.options[0]));
  const plannedCodes = plan[0].sections.map((s) => s.course);
  const before = buildCandidates(audit, catalog, { termLabel: 'Spring 2028' });
  const after = buildCandidates(audit, catalog, { termLabel: 'Spring 2028', huskyPlan: plan });
  for (const code of plannedCodes) {
    assert.ok(before.candidates.some((c) => c.course === code) || before.slots.length > 0);
    assert.ok(!after.candidates.some((c) => c.course === code), `${code} is already planned`);
  }
  const neededBefore = before.slots.reduce((a, s) => a + s.needed, 0);
  const neededAfter = after.slots.reduce((a, s) => a + s.needed, 0);
  assert.ok(neededAfter < neededBefore, 'fewer courses still needed once the plan counts');
  // Rebuilding the same term replaces the plan instead of excluding its own courses.
  const sameTerm = buildCandidates(audit, catalog, { termLabel: 'Fall 2027', huskyPlan: plan });
  assert.ok(plannedCodes.some((code) => sameTerm.candidates.some((c) => c.course === code)));
});

test('Husky Plan meets prerequisites for later terms (MKTG 3401 planned → MKTG 3501 opens up)', () => {
  const audit = sampleAudit();
  const plan: PlannedTerm[] = [
    {
      term: 'Fall 2027',
      termCode: '202810',
      optionLabel: 'Best for your degree',
      chosenAt: '2026-12-07T18:05:00.000Z',
      sections: [{ course: 'MKTG 3401', title: 'Marketing Research', crn: '90001', credits: 4, meetings: [], instructor: null, campus: 'Boston', seatsWhenChosen: 5, waitlisted: false, countsToward: [], nupath: [] }],
    },
  ];
  const without = compareAuditToCatalog(audit, catalog, { planningTerm: 'Spring 2028' });
  assert.ok(without.notYetEligible.some((o) => o.course === 'MKTG 3501'));
  const withPlan = compareAuditToCatalog(audit, catalog, { planningTerm: 'Spring 2028', plannedRecords: planRecords(plan, 'Spring 2028') });
  assert.ok(!withPlan.notYetEligible.some((o) => o.course === 'MKTG 3501'), 'eligible once the planned course is done');
  const eligible = [...withPlan.canTakeNow, ...withPlan.canTakeAfterInProgress].find((o) => o.course === 'MKTG 3501');
  assert.ok(eligible, 'listed as something to take');
  assert.ok(![...withPlan.canTakeNow, ...withPlan.canTakeAfterInProgress].some((o) => o.course === 'MKTG 3401'), 'the planned course itself is not offered again');
});

test('Schedules: NUpath gaps are filled from the live search, and a failed NUpath search is not fatal', async () => {
  const phil = sec('PHIL 1145', [1, 3, 4], '1030', '1135', { nupath: ['ER', 'DD'] });
  const res = await buildFall2027(noCoop(), fakeService({ nupath: { ER: [phil] } }));
  const found = res.candidates.find((c) => c.course === 'PHIL 1145');
  assert.ok(found, 'found by the NUpath attribute');
  assert.equal(found!.source, 'NUPATH_SEARCH');

  const quiet = await buildFall2027(noCoop(), fakeService({ failNupath: true }));
  assert.ok(quiet.options.length > 0, 'schedules still come back');
  assert.ok(!quiet.candidates.some((c) => c.source === 'NUPATH_SEARCH'));
});

test('Schedules: co-op term warning, SearchNEU backup notice, and building without an audit', async () => {
  const coop = await buildScheduleResponse(
    { term: '202730', prefs: readPrefs({}), include: [], exclude: [], fresh: false },
    { audit: sampleAudit(), context: SAMPLE_STUDENT_CONTEXT, catalog, service: fakeService() },
  );
  assert.ok(coop.coopTerm);
  assert.match(coop.warnings.join(' '), /co-op term/);

  const backup = await buildFall2027(noCoop(), fakeService({ source: 'SEARCHNEU' }));
  assert.equal(backup.source, 'SEARCHNEU');
  assert.match(backup.problem ?? '', /SearchNEU/);

  const service = fakeService();
  const guest = await buildScheduleResponse({ term: '202810', prefs: readPrefs({}), include: ['FINA 4370', 'MKTG 3401'], exclude: [], fresh: false }, { audit: null, context: null, catalog, service });
  assert.equal(guest.usedAudit, false);
  assert.deepEqual(service.lookups[0].sort(), ['FINA 4370', 'MKTG 3401'], 'only the courses the student typed are looked up');
  assert.ok(guest.options[0].courses.length === 2);
  assert.ok(guest.options[0].courses.every((c) => c.checkPrerequisites), 'hand-added courses are flagged for a prerequisite check');
});

test('Schedules: instructor names reach the options', async () => {
  const res = await buildFall2027(noCoop());
  assert.ok(res.options.every((o) => o.courses.every((c) => c.section.instructor === 'Staff, Pat')));
});

/* ---------------------------------------------------------------- Husky Plan through the account store and a new upload */

test('Husky Plan survives the encrypted account store and a fresh audit upload', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aaa-int-'));
  const saved = { DATABASE_FILE: process.env.DATABASE_FILE, AUTH_SECRET: process.env.AUTH_SECRET };
  process.env.DATABASE_FILE = path.join(dir, 'test.db');
  process.env.AUTH_SECRET = 'integration-test-secret-0123456789abcdef';
  const { saveAudit, updateAuditContext, latestAudit } = await import('../src/features/auth/saved-data');
  const { closeDatabase } = await import('../src/features/auth/db');
  after(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
    process.env.DATABASE_FILE = saved.DATABASE_FILE;
    process.env.AUTH_SECRET = saved.AUTH_SECRET;
  });

  const own = parseAuditText(SAMPLE_AUDIT_TEXT, { isSample: false });
  const res = await buildFall2027(noCoop());
  const plan = withPlannedTerm([], toPlannedTerm(res, res.options[0]));
  const email = 'student@northeastern.edu';
  const id = saveAudit(email, { audit: own, context: noCoop(), fileName: 'audit.pdf' });
  updateAuditContext(email, id, sanitizeStudentContext({ ...noCoop(), huskyPlan: plan }, own));
  const back = latestAudit(email)!;
  assert.deepEqual(back.context.huskyPlan, plan, 'the plan comes back exactly after encryption');

  // A newer audit arrives with empty planning fields (what the upload form sends).
  const fresh = sanitizeStudentContext({ planningTerm: 'Fall 2027' }, own);
  const carried = carryPlanForward(fresh, own, { audit: back.audit, context: back.context });
  assert.deepEqual(carried.huskyPlan, plan, 'the plan is kept');
  assert.equal(carried.planningTerm, 'Fall 2027', 'the new planning details win');
  const replaced = carryPlanForward({ ...fresh, huskyPlan: [plan[0]] }, own, { audit: back.audit, context: { ...back.context, huskyPlan: [] } });
  assert.equal(replaced.huskyPlan?.length, 1, 'a plan sent with the upload is used as-is');
  assert.equal(carryPlanForward(fresh, sampleAudit(), { audit: back.audit, context: back.context }).huskyPlan?.length ?? 0, 0, 'never carried onto the sample audit');
});

/* ---------------------------------------------------------------- advisor chat */

test('Chat: check_class_openings is available without an audit and runs through the tool registry', async () => {
  assert.ok(toolsForMode('GENERAL').some((t) => t.name === 'check_class_openings'));
  assert.ok(toolsForMode('PERSONALIZED').some((t) => t.name === 'check_class_openings'));
  const g = globalThis as Record<string, unknown>;
  const previous = g.__askAnAdvisorClassOpenings;
  g.__askAnAdvisorClassOpenings = { version: SERVICE_VERSION, service: fakeService() };
  try {
    const webSources: WebSource[] = [];
    const out = await runTool('check_class_openings', { courses: ['fina4390', 'MKTG 2301', 'ACCT 9999'], term: 'Fall 2027' }, { ...sampleCtx(), audit: null, webSources });
    assert.equal(out.ok, true);
    assert.equal(webSources.length, 1, 'the class search is a citable source');
    assert.equal(webSources[0].site, 'nubanner.neu.edu');
    assert.equal((out as { result: { src: number } }).result.src, 1);
    const cited = verifyAnswer('FINA 4390 has 2 of 40 seats open [src:1].', { audit: null, catalog, webSources, toolResults: [out], userText: '' });
    assert.deepEqual(cited.sources, { count: 1, invalid: [] });
    const bare = verifyAnswer('Fintech Electives still need two courses [R09.3].', { audit: sampleAudit(), catalog, webSources, toolResults: [], userText: '' });
    assert.deepEqual(bare.citations, { count: 1, invalid: [] }, 'a bare [R09.3] counts as an audit citation');
    const labels = citationLabels(sampleAudit());
    assert.match(linkCitations('Fintech Electives [R09.3]; see [§R05].', labels), /^Fintech Electives \[§ [^\]]+\]\(#cite-R09\.3\); see \[§ [^\]]+\]\(#cite-R05\)\.$/);
    assert.equal(linkCitations('[R09.3](https://example.com)', labels), '[R09.3](https://example.com)', 'markdown link text is left alone');
    const result = (out as { result: { courses: Array<{ course: string; offered: boolean; open_sections: number; full_sections: number; sections: Array<{ seats: string }> }>; checked_at: string } }).result;
    assert.equal(result.checked_at, '2026-12-07T18:00:00.000Z');
    const [fina, mktg, acct] = result.courses;
    assert.equal(fina.course, 'FINA 4390');
    assert.equal(fina.open_sections, 1);
    assert.equal(fina.sections[0].seats, '2 of 40 open');
    assert.equal(mktg.full_sections, 1);
    assert.equal(acct.offered, false);
    assert.match(out.summary, /Open now: FINA 4390/);

    const bad = await runTool('check_class_openings', { courses: ['not a course'] }, sampleCtx());
    assert.equal(bad.ok, false);
  } finally {
    g.__askAnAdvisorClassOpenings = previous;
  }
});

test('Chat: Husky Plan courses and totals count as known in answer checking, and are in the prompt', async () => {
  const audit = sampleAudit();
  const plan = withPlannedTerm([], {
    term: 'Fall 2027',
    termCode: '202810',
    optionLabel: 'Best for your degree',
    chosenAt: '2026-12-07T18:05:00.000Z',
    sections: [
      { course: 'PHIL 1145', title: 'Technology and Human Values', crn: '41711', credits: 4, meetings: [], instructor: null, campus: 'Boston', seatsWhenChosen: 10, waitlisted: false, countsToward: [], nupath: ['ER'] },
      { course: 'FINA 4370', title: 'Financial Modeling', crn: '90002', credits: 4, meetings: [], instructor: null, campus: 'Boston', seatsWhenChosen: 7, waitlisted: false, countsToward: [], nupath: [] },
    ],
  });
  const context = { ...noCoop(), huskyPlan: plan };
  const earnedAndIp = audit.credits.earned + audit.credits.inProgress;
  const answer = `Your Husky Plan has PHIL 1145 for Fall 2027, 8 SH in all, which brings you to ${earnedAndIp + 8} SH with ${audit.credits.required - earnedAndIp - 8} SH left.`;
  const without = verifyAnswer(answer, { audit, catalog, toolResults: [], userText: '' });
  assert.deepEqual(without.courseCodes.unverified, ['PHIL 1145'], 'without the plan the course looks invented');
  const withPlan = verifyAnswer(answer, { audit, catalog, toolResults: [], userText: '', studentContext: context });
  assert.deepEqual(withPlan.courseCodes.unverified, []);
  assert.deepEqual(withPlan.creditFigures.unverified, []);

  const { stable } = buildSystemPrompt({ mode: 'PERSONALIZED', studentContext: context, auditContext: null, catalogEdition: catalog.edition, today: NOW, flags: [] } as Parameters<typeof buildSystemPrompt>[0]);
  assert.match(stable, /"huskyPlan"/);
  assert.match(stable, /PHIL 1145/);
  assert.match(stable, /check_class_openings/);
});

function fakeStream(text: string, final: LlmMessage): LlmStream {
  return {
    async *[Symbol.asyncIterator]() {
      if (text) yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } };
    },
    finalMessage: async () => final,
    abort() {},
  };
}

test('Chat: a full advisor turn checks live seats and its answer passes verification', async () => {
  const g = globalThis as Record<string, unknown>;
  const previous = g.__askAnAdvisorClassOpenings;
  g.__askAnAdvisorClassOpenings = { version: SERVICE_VERSION, service: fakeService() };
  const reply = 'FINA 4390 has an open section (CRN 90004, 2 of 40 seats) as of the last check.\n\n### Next steps\n- Register in Student Hub.';
  const rounds = [
    fakeStream('', { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'toolu_1', name: 'check_class_openings', input: { courses: ['FINA 4390'], term: 'Fall 2027' } }] } as LlmMessage),
    fakeStream(reply, { stop_reason: 'end_turn', content: [{ type: 'text', text: reply }] } as LlmMessage),
  ];
  const client: AnthropicLike = { messages: { stream: () => rounds.shift()! } };
  const events: StreamEvent[] = [];
  try {
    for await (const e of runAdvisorTurn({
      turns: [{ role: 'user', content: 'Is FINA 4390 open in Fall 2027?' }],
      audit: sampleAudit(),
      context: noCoop(),
      catalog,
      client,
      model: 'claude-opus-5-5',
      maxTokens: 4000,
      effort: 'medium',
      now: NOW,
    })) events.push(e);
  } finally {
    g.__askAnAdvisorClassOpenings = previous;
  }
  const end = events.find((e) => e.type === 'tool_end') as Extract<StreamEvent, { type: 'tool_end' }>;
  assert.equal(end.name, 'check_class_openings');
  assert.equal(end.ok, true);
  const verification = events.find((e) => e.type === 'verification') as Extract<StreamEvent, { type: 'verification' }>;
  assert.deepEqual(verification.result.courseCodes.unverified, []);
  assert.deepEqual(verification.result.creditFigures.unverified, []);
});

test('Chat: with a what-if audit loaded, a question about switching runs the comparison before the model answers', async () => {
  const audit = sampleAudit();
  setWhatIf(audit, { audit: parseAuditText(SAMPLE_WHAT_IF_TEXT, { isSample: true }), fileName: 'what-if.pdf', attachedAt: 0 });
  const reply = 'Switching to Economics, BS adds about 4 SH, so graduation could move from May 2028 to December 2028.';
  const sent: Array<Record<string, unknown>> = [];
  const client: AnthropicLike = {
    messages: {
      stream: (body: Record<string, unknown>) => {
        sent.push(structuredClone(body));
        return fakeStream(reply, { stop_reason: 'end_turn', content: [{ type: 'text', text: reply }] } as LlmMessage);
      },
    },
  };
  const events: StreamEvent[] = [];
  for await (const e of runAdvisorTurn({ turns: [{ role: 'user', content: 'When would I graduate if I switched to Economics?' }], audit, context: noCoop(), catalog, client, model: 'test', maxTokens: 4000, effort: null, now: NOW })) events.push(e);

  const order = events.map((e) => e.type);
  assert.ok(order.indexOf('tool_end') >= 0 && order.indexOf('tool_end') < order.indexOf('text'), order.join(','));
  const end = events.find((e) => e.type === 'tool_end') as Extract<StreamEvent, { type: 'tool_end' }>;
  assert.equal(end.name, 'compare_programs');
  const messages = sent[0].messages as Array<{ role: string; content: unknown }>;
  assert.equal(messages.length, 3, 'question, the comparison call, its result');
  assert.match(JSON.stringify(messages[2].content), /December 2028/);
  assert.match(JSON.stringify(sent[0].system), /what-if audit loaded for Economics, BS/);
  const verification = events.find((e) => e.type === 'verification') as Extract<StreamEvent, { type: 'verification' }>;
  assert.deepEqual(verification.result.creditFigures.unverified, []);
});
