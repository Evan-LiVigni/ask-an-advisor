import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePrograms, comparisonToolView, MIN_RECORD_MATCH } from '../src/features/change-major/compare';
import { graduationView } from '../src/features/change-major/tools';
import { SAMPLE_WHAT_IF_TEXT } from '../src/features/change-major/sample-what-if';
import { clearWhatIf, getWhatIf, setWhatIf } from '../src/features/change-major/what-if-store';
import { parseAuditText } from '../src/features/degree-audit/parser';
import { autoToolCalls, runToolSync, toolsForMode, toolTurnNotes } from '../src/features/chat/tool-registry';
import { buildSystemPrompt } from '../src/features/chat/prompt';
import { lookupNuPolicy } from '../src/shared/policy/nu-curriculum';
import { scanMessageForEscalations } from '../src/shared/escalations';
import { EMPTY_STUDENT_CONTEXT } from '../src/shared/types/audit';
import { verifyAnswer } from '../src/features/chat/grounding';
import { catalog, sampleAudit, sampleCtx } from './helpers';

type R = Record<string, any>;
const whatIfAudit = () => parseAuditText(SAMPLE_WHAT_IF_TEXT, { isSample: true });

test('change of major: the sample what-if audit reads cleanly', () => {
  const w = whatIfAudit();
  assert.equal(w.parseReport.confidence, 'HIGH');
  assert.equal(w.header.programCode, 'ECON-BS');
  assert.equal(w.credits.remainingAfterInProgress, 40);
});

test('change of major: comparing the sample audit with itself shows nothing left to add', () => {
  const c = comparePrograms(sampleAudit(), sampleAudit());
  assert.equal(c.sameProgram, true);
  assert.equal(c.recordMatch.ratio, 1);
  assert.equal(c.impact.extraSh, 0);
  assert.equal(c.impact.extraSemesters, 0);
  assert.equal(c.impact.direction, 'SAME');
  assert.equal(c.totals.shLosingProgramCredit, 0);
  assert.equal(c.leftBehind.length, 0);
  assert.ok(c.newProgramOpen.every((r) => r.alsoOpenNow), 'every open requirement is the one already open');
  assert.ok(c.warnings.some((w) => /same program/.test(w)));
});

test('change of major: BSBA → Economics sorts every course and lines up the requirements', () => {
  const c = comparePrograms(sampleAudit(), whatIfAudit());
  assert.equal(c.sameProgram, false);
  assert.equal(c.current.program, 'Business Administration, BSBA (Boston)');
  assert.equal(c.whatIf.program, 'Economics, BS');
  assert.equal(c.recordMatch.ratio, 1);
  assert.deepEqual(c.warnings, []);

  // Transfer ECON and MATH still count toward the new major; co-op still fills experiential learning.
  const still = c.courses.stillCount.map((m) => m.course);
  for (const code of ['ECON 1115', 'ECON 1116', 'MATH 1341', 'COOP 3945']) assert.ok(still.includes(code), `${code} still counts`);
  assert.equal(c.totals.shStillCounting, 12);

  // 12 finished and 3 in-progress business courses lose their major credit and become general electives.
  const lost = c.courses.becomeElectives.filter((m) => m.losesProgramCredit);
  assert.equal(lost.length, 15);
  assert.equal(c.totals.shLosingProgramCredit, 60);
  const fina4512 = lost.find((m) => m.course === 'FINA 4512')!;
  assert.equal(fina4512.inProgress, true);
  assert.match(fina4512.currentRoles[0].name, /Finance Concentration/);
  // MGSC 2301 keeps its NUpath AD even as an elective.
  assert.deepEqual(c.courses.becomeElectives.find((m) => m.course === 'MGSC 2301')!.nupath, ['AD']);
  // PSYC 1101 was already a general elective, so it doesn't "lose" anything.
  assert.equal(c.courses.becomeElectives.find((m) => m.course === 'PSYC 1101')!.losesProgramCredit, false);

  // What's left in Economics: 10 courses in the major block, Calculus 2.
  const names = c.newProgramOpen.map((r) => r.name);
  assert.ok(names.includes('Economics Major Requirements: Statistics'));
  assert.deepEqual(c.newProgramOpen.find((r) => /Electives/.test(r.name))!.options, ['ECON 3XXX', 'ECON 4XXX']);
  assert.equal(c.whatIf.openRequirementSh, 44);

  // Left behind: Strategy in Action and the open concentration parts.
  const behind = c.leftBehind.map((r) => r.id);
  for (const id of ['R05.7', 'R08.2', 'R09.2', 'R09.3', 'R10.1', 'R10.2']) assert.ok(behind.includes(id), `${id} left behind`);
  assert.equal(c.leftBehind.find((r) => r.id === 'R09.2')!.inProgress, true);

  // Current: 40 SH left covers 24 SH of open requirements. Economics needs 44, so 4 SH (one course) more.
  assert.equal(c.current.openRequirementSh, 24);
  assert.equal(c.current.estimatedShToFinish, 40);
  assert.equal(c.whatIf.estimatedShToFinish, 44);
  assert.equal(c.impact.extraSh, 4);
  assert.equal(c.impact.extraCourses, 1);
  assert.equal(c.impact.extraSemesters, 1);
  assert.equal(c.impact.direction, 'LONGER');
});

test("change of major: a what-if audit from someone else's record is caught", () => {
  const other = parseAuditText(
    SAMPLE_WHAT_IF_TEXT.replace(/^\s+(?:TR|FL2\d|SP2\d|S22\d)\s+[A-Z]{4}\d{4}.*\n/gm, '').replace('GENERAL ELECTIVES)', 'GENERAL ELECTIVES)\n           FL25 HIST1130   4.00 A    INTRO TO HISTORY'),
    { isSample: true },
  );
  const c = comparePrograms(sampleAudit(), other);
  assert.ok(c.recordMatch.ratio < MIN_RECORD_MATCH);
  assert.ok(c.warnings.some((w) => /same courses/.test(w)));
});

test('compare_programs: no what-if yet returns the steps; with one it returns the comparison and an advisor flag', () => {
  const ctx = sampleCtx();
  assert.ok(toolsForMode('PERSONALIZED').some((t) => t.name === 'compare_programs'));
  assert.ok(!toolsForMode('GENERAL').some((t) => t.name === 'compare_programs'), 'hidden without an audit');

  const empty = runToolSync('compare_programs', {}, ctx);
  assert.equal(empty.ok, true);
  assert.equal((empty.result as R).what_if_loaded, false);
  assert.match((empty.result as R).how_to_get_a_what_if_audit[1], /Select a Different Program/);
  assert.equal(empty.escalations[0].id, 'CHANGE_OF_MAJOR');

  setWhatIf(ctx.audit!, { audit: whatIfAudit(), fileName: 'what-if.pdf', attachedAt: 0 });
  const out = runToolSync('compare_programs', {}, ctx);
  const r = out.result as R;
  assert.equal(out.ok, true);
  assert.equal(r.what_if_loaded, true);
  assert.equal(r.impact.extra_sh, 4);
  assert.equal(r.courses_that_lose_major_credit.total, 15, 'the same count the Change of major tab shows');
  assert.equal(r.courses_already_general_electives_or_nupath_only.total, 4);
  assert.ok(r.courses_that_lose_major_credit.more > 0, 'long lists are trimmed for the model');
  assert.equal(out.summary, 'Business Administration, BSBA (Boston) → Economics, BS: about 4 SH more');
  assert.deepEqual(r.graduation, { expected_now: 'May 2028', if_it_takes_the_extra_semesters: 'December 2028', could_stay_the_same_if: r.graduation.could_stay_the_same_if }, 'dates come from the tool, not the model');
  assert.equal(r.in_one_line, 'About 4 SH more (1 more course). Graduation moves from May 2028 to about December 2028 if it takes an extra semester, or stays May 2028 if the extra course fits into terms already planned.');
  assert.equal(graduationView({ month: 12, year: 2027 }, 1)?.if_it_takes_the_extra_semesters, 'May 2028');
  assert.equal(graduationView({ month: 5, year: 2028 }, 2)?.if_it_takes_the_extra_semesters, 'May 2029');
  assert.deepEqual(graduationView({ month: 5, year: 2028 }, 0), { expected_now: 'May 2028', if_you_switch: 'May 2028' });
  assert.equal(graduationView(null, 1), null);
  assert.equal(out.escalations[0].id, 'CHANGE_OF_MAJOR');

  // Course codes the advisor quotes from the comparison pass answer verification.
  const check = verifyAnswer('You would still need **ECON 2315** and **MATH 1342**, about 4 SH more.', {
    audit: ctx.audit, catalog, toolResults: [out.result], userText: 'what if I switch to economics?',
  });
  assert.deepEqual(check.courseCodes.unverified, []);
  assert.deepEqual(check.creditFigures.unverified, []);

  // The chat is told the what-if audit is there, so it compares instead of asking for an upload.
  const notes = toolTurnNotes('PERSONALIZED', ctx);
  assert.ok(notes.some((n) => /what-if audit loaded for Economics, BS/.test(n) && /compare_programs/.test(n)), notes.join(' | '));
  const prompt = buildSystemPrompt({ mode: 'PERSONALIZED', auditContext: null, studentContext: EMPTY_STUDENT_CONTEXT, catalogEdition: 'test', today: new Date('2026-12-07T12:00:00Z'), flags: [], toolNotes: notes });
  assert.match(prompt.turn, /<available_this_turn>[\s\S]*compare_programs/);
  assert.match(prompt.stable, /## Scope[\s\S]*can only help with Northeastern academic planning/, 'off-topic questions get a one-line "can\'t help"');
  assert.deepEqual(autoToolCalls('PERSONALIZED', 'When would I graduate if I switched to Economics?', ctx), [{ name: 'compare_programs', input: {} }]);
  assert.deepEqual(autoToolCalls('PERSONALIZED', 'What does econometrics cover? I mean economics in general', ctx).map((c) => c.name), ['compare_programs']);
  assert.deepEqual(autoToolCalls('PERSONALIZED', 'How many credits do I have left?', ctx), [], 'unrelated questions are left to the model');

  clearWhatIf(ctx.audit!);
  assert.equal(getWhatIf(ctx.audit!), null);
  assert.deepEqual(toolTurnNotes('PERSONALIZED', ctx).filter((n) => /what-if/.test(n)), [], 'no note once it is removed');
});

test('compare_programs: the what-if audit belongs to one current audit only', () => {
  const ctx = sampleCtx();
  setWhatIf(ctx.audit!, { audit: whatIfAudit(), fileName: null, attachedAt: 0 });
  // A different (re-uploaded) current audit starts with no what-if audit.
  assert.equal((runToolSync('compare_programs', {}, sampleCtx()).result as R).what_if_loaded, false);
});

test('change of major: the question raises the advisor flag and the policy lookup finds the catalog rule', () => {
  for (const q of ['What if I switch my major to economics?', 'Should I change majors?', 'I ran a what-if audit', 'thinking about a different major']) {
    assert.ok(scanMessageForEscalations(q, EMPTY_STUDENT_CONTEXT).some((f) => f.id === 'CHANGE_OF_MAJOR'), q);
  }
  assert.ok(!scanMessageForEscalations('What are my major requirements?', EMPTY_STUDENT_CONTEXT).some((f) => f.id === 'CHANGE_OF_MAJOR'));
  assert.equal(lookupNuPolicy('change major').matches[0]?.id, 'declaring-changing-majors');
  const view = comparisonToolView(comparePrograms(sampleAudit(), whatIfAudit()));
  assert.match(String(view.how_to_cite), /\[§ID\]/);
});
