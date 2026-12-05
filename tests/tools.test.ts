import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runToolSync as runTool } from '../src/features/chat/tool-registry';
import { sampleCtx } from './helpers';

type R = Record<string, any>;
const run = (name: string, input: unknown, ctx = sampleCtx()) => runTool(name, input, ctx);

test('prerequisites: pending, not met, no data, satisfied, already done, none listed', () => {
  assert.equal((run('check_course_prerequisites', { target_course: 'FINA 4390' }).result as R).status, 'SATISFIED_PENDING_IN_PROGRESS');
  const sameTerm = run('check_course_prerequisites', { target_course: 'FINA 4390', planned_term: 'Fall 2026' }).result as R;
  assert.equal(sameTerm.status, 'NOT_SATISFIED');
  const mktg = run('check_course_prerequisites', { target_course: 'MKTG 3402' }).result as R;
  assert.equal(mktg.status, 'NOT_SATISFIED');
  assert.match(mktg.missing[0], /CS 2000 \| CIS 200M \| CS 2100/);
  assert.equal((run('check_course_prerequisites', { target_course: 'STRT 4501' }).result as R).status, 'NO_DATA');
  assert.equal((run('check_course_prerequisites', { target_course: 'FINA 4219' }).result as R).status, 'SATISFIED');
  assert.equal((run('check_course_prerequisites', { target_course: 'FINA 3303' }).result as R).status, 'ALREADY_COMPLETED');
  assert.equal((run('check_course_prerequisites', { target_course: 'MKTG 2601' }).result as R).status, 'NONE_LISTED');
});

test('prerequisites: courses not on the audit are hypothetical and reported', () => {
  const r = run('check_course_prerequisites', { target_course: 'MKTG 3402', completed_and_in_progress_courses: ['MKTG 2601', 'FINA 3303'] }).result as R;
  assert.equal(r.status, 'SATISFIED_IF_PLANNED');
  assert.deepEqual(r.unverified_courses, ['MKTG 2601']);
});

const PLAN_A = [
  { course: 'FINA 4390', term: 'Summer 2 2027' },
  { course: 'MKTG 4506', term: 'Summer 2 2027' },
  { course: 'STRT 4501', term: 'Fall 2027' },
  { course: 'FINA 4350', term: 'Fall 2027' },
  { course: 'MKTG 4508', term: 'Fall 2027' },
  { course: 'FINA 4219', term: 'Fall 2027' },
  { course: 'ELECTIVE (EI)', term: 'Spring 2028' },
  { course: 'ELECTIVE (ER)', term: 'Spring 2028' },
  { course: 'ELECTIVE', term: 'Spring 2028' },
  { course: 'ELECTIVE', term: 'Spring 2028' },
];

test('projection: a full plan reaches 128 SH by Spring 2028', () => {
  const out = run('calculate_credit_projection', { planned_courses: PLAN_A });
  const r = out.result as R;
  assert.equal(r.projected_total_sh, 128);
  assert.equal(r.remaining_sh_after_plan, 0);
  assert.equal(r.graduation_check.meets_total_hours_by_target, true);
  assert.equal(out.escalations.length, 0);
  const fina4350 = r.planned_courses.find((c: R) => c.course === 'FINA 4350');
  assert.equal(fina4350.prerequisites.status, 'SATISFIED_PENDING_IN_PROGRESS');
  assert.ok(fina4350.could_satisfy.some((m: R) => m.id === 'R09.3'));
});

test('projection: skipping Summer 2 leaves an 8 SH shortfall', () => {
  const r = run('calculate_credit_projection', { planned_courses: PLAN_A.filter((p) => !p.term.startsWith('Summer')) }).result as R;
  assert.equal(r.projected_total_sh, 120);
  assert.equal(r.graduation_check.shortfall_sh, 8);
  assert.ok(r.graduation_check.terms_without_planned_courses.includes('Summer 2 2027'));
});

test('projection: overload, co-op, and F-1 flags', () => {
  const five = ['FINA 4390', 'FINA 4350', 'FINA 4219', 'MKTG 4506', 'MKTG 4508'].map((course) => ({ course, term: 'Fall 2027' }));
  assert.ok(run('calculate_credit_projection', { planned_courses: five }).escalations.some((f) => f.id === 'OVERLOAD'));
  const coop = [{ course: 'FINA 4219', term: 'Spring 2027' }, { course: 'MKTG 4506', term: 'Spring 2027' }];
  assert.ok(run('calculate_credit_projection', { planned_courses: coop }).escalations.some((f) => f.id === 'COOP'));
  const light = [{ course: 'FINA 4219', term: 'Fall 2027' }, { course: 'MKTG 4506', term: 'Fall 2027' }];
  const ids = run('calculate_credit_projection', { planned_courses: light }, sampleCtx({ internationalStudent: true })).escalations.map((f) => f.id);
  assert.deepEqual(ids.sort(), ['INTERNATIONAL', 'REDUCED_LOAD']);
});

test('remaining requirements: concentration items, eligibility, NUpath view', () => {
  const r = run('get_remaining_requirements', { category: 'concentration' }).result as R;
  assert.deepEqual(r.open_items.map((i: R) => i.id), ['R08.2', 'R09.2', 'R09.3', 'R10.1', 'R10.2']);
  const fintech = r.open_items.find((i: R) => i.id === 'R09.3');
  assert.equal(fintech.options.find((o: R) => o.course === 'FINA 4390').eligibility, 'ELIGIBLE_AFTER_IN_PROGRESS');
  assert.equal(fintech.options.find((o: R) => o.course === 'CS 4520').eligibility, 'NO_PREREQ_DATA');
  const byName = run('get_remaining_requirements', { category: 'Marketing' }).result as R;
  assert.deepEqual(byName.open_items.map((i: R) => i.id), ['R10.1', 'R10.2']);
  const nupath = run('get_remaining_requirements', { category: 'nupath' }).result as R;
  assert.deepEqual(nupath.open_items.map((i: R) => i.code), ['EI', 'DD', 'ER', 'WD', 'WI', 'CE']);
  assert.ok(nupath.open_items[0].catalog_courses_with_attribute.some((c: R) => c.course === 'PHTH 2300'));
});

test('credit summary and policy lookup', () => {
  const s = run('get_credit_summary', {});
  assert.equal((s.result as R).remaining_after_in_progress_sh, 40);
  assert.equal((s.result as R).cite, '[§R01]');
  const p = run('lookup_nu_policy', { query: 'Can I take classes during co-op?' }).result as R;
  assert.equal(p.matches[0].id, 'coop-and-courses');
  assert.equal(run('lookup_nu_policy', { query: 'third concentration' }).result && (run('lookup_nu_policy', { query: 'third concentration' }).result as R).matches[0].id, 'bsba-concentrations');
});
