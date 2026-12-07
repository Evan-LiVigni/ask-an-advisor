import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareAuditToCatalog, comparisonToolView, formatComparisonReport, type CatalogComparison, type CourseOption } from '../src/features/degree-audit/catalog-comparison';
import { degreeAuditTools } from '../src/features/degree-audit/tools';
import { parseAuditText } from '../src/features/degree-audit/parser';
import { SAMPLE_AUDIT_TEXT } from '../src/features/degree-audit/sample-audit';
import { BASE_CATALOG, type CatalogCourseRecord } from '../src/shared/catalog/data/base-2026-27';
import { createCatalog } from '../src/shared/catalog/catalog';
import { catalog, sampleAudit, sampleCtx } from './helpers';

const PLANNING = 'Summer 2 2027';
const compare = (term: string | null = PLANNING) => compareAuditToCatalog(sampleAudit(), catalog, { planningTerm: term });
const find = (list: CourseOption[], code: string) => list.find((o) => o.course === code);
const option = (c: CatalogComparison, code: string): CourseOption | undefined =>
  [...c.canTakeNow, ...c.canTakeAfterInProgress, ...c.notYetEligible, ...c.needsManualCheck].find((o) => o.course === code);

test('comparison: the only remaining option is a must-take, and it counts toward both items', () => {
  const c = compare();
  assert.deepEqual(c.mustTake.map((o) => o.course), ['STRT 4501']);
  assert.deepEqual(find(c.mustTake, 'STRT 4501')?.countsToward.map((r) => r.id), ['R04.13', 'R05.7']);
  assert.deepEqual(c.requirements.find((r) => r.id === 'R05.7')?.mustTake, ['STRT 4501']);
  // A list of 24 options is a choice, not a requirement.
  assert.deepEqual(c.requirements.find((r) => r.id === 'R08.2')?.mustTake, []);
});

test('comparison: requirements DARS marks IP need nothing new', () => {
  const c = compare();
  assert.deepEqual(c.completingWithInProgress.map((r) => r.id), ['R04.10', 'R09.2', 'R10.1']);
  assert.ok(!c.requirements.some((r) => ['R04.10', 'R09.2', 'R10.1'].includes(r.id)));
  assert.deepEqual(c.completingWithInProgress.find((r) => r.id === 'R09.2')?.appliedCourses, ['FINA 4335']);
});

test('comparison: eligibility buckets, missing prerequisites, and unlocks', () => {
  const c = compare();
  assert.equal(find(c.canTakeAfterInProgress, 'FINA 4390')?.eligibility, 'ELIGIBLE_AFTER_IN_PROGRESS');
  assert.equal(find(c.canTakeNow, 'FINA 4219')?.eligibility, 'ELIGIBLE_NOW');
  const mktg3402 = find(c.notYetEligible, 'MKTG 3402');
  assert.ok(mktg3402);
  assert.match(mktg3402.missingPrerequisites[0], /CS 2000 \| CIS 200M/);
  assert.ok(find(c.canTakeNow, 'MKTG 3401')?.unlocks.includes('MKTG 3501'));
  assert.deepEqual(find(c.notYetEligible, 'MKTG 3501')?.unlockedBy, ['MKTG 3401', 'MKTG 3402']);
  assert.equal(find(c.needsManualCheck, 'CS 4520')?.eligibility, 'NO_PREREQ_DATA');
  // Courses already completed or in progress never show up as options.
  for (const taken of ['FINA 3303', 'FINA 4335', 'MKTG 2602', 'ENGW 3304']) assert.equal(option(c, taken), undefined, taken);
});

test('comparison: an in-progress course in the planned term does not count yet', () => {
  assert.equal(option(compare('Fall 2026'), 'FINA 4390')?.eligibility, 'NOT_YET');
  assert.equal(option(compare(null), 'FINA 4390')?.eligibility, 'ELIGIBLE_AFTER_IN_PROGRESS');
});

test('comparison: courses that could count toward two open requirements', () => {
  const c = compare();
  const fintech = ['FINA 2730', 'FINA 4340', 'FINA 4350', 'FINA 4390', 'FINA 4460'];
  for (const code of fintech) assert.deepEqual(find(c.doubleCountCandidates, code)?.countsToward.map((r) => r.id), ['R08.2', 'R09.3'], code);
  assert.ok(find(c.doubleCountCandidates, 'PHTH 2300'));
});

test('comparison: wildcard lists expand against the catalog and honor NOT FROM', () => {
  const text = SAMPLE_AUDIT_TEXT.replace(
    /SELECT FROM: FINA2720 FINA2730[\s\S]*?NOT FROM: FINA3740 FINA3750/,
    'SELECT FROM: FINA4XXX\n           NOT FROM: FINA4983',
  );
  const c = compareAuditToCatalog(parseAuditText(text, { isSample: true }), catalog, { planningTerm: PLANNING });
  const finance = c.requirements.find((r) => r.id === 'R08.2');
  assert.ok(finance);
  assert.ok(finance.options.includes('FINA 4219'));
  assert.ok(finance.options.includes('FINA 4390'));
  assert.ok(!finance.options.includes('FINA 4983'), 'NOT FROM is excluded');
  assert.ok(!finance.options.includes('FINA 4512'), 'the course applied here is not an option');
  assert.ok(finance.options.every((code) => code.startsWith('FINA 4')));
  assert.deepEqual(finance.takenButAppliedElsewhere, ['FINA 4335']);
  assert.equal(finance.optionsComplete, true);
});

test('comparison: NUpath lists are never treated as complete', () => {
  const c = compare();
  const ei = c.requirements.find((r) => r.id === 'R04.2');
  assert.ok(ei);
  assert.deepEqual([...ei.options].sort(), ['PHTH 2300', 'THTR 1120']);
  assert.equal(ei.optionsComplete, false);
  assert.deepEqual(ei.mustTake, []);
  const er = c.requirements.find((r) => r.id === 'R04.8');
  assert.equal(er?.shortOfOptions, true);
});

test('comparison: coverage gaps name the subjects to scrape', () => {
  const c = compare();
  assert.ok(c.coverageGaps.subjects.includes('STRT'));
  assert.ok(c.coverageGaps.subjects.includes('CS'));
  assert.ok(!c.coverageGaps.subjects.includes('FINA'));
  assert.match(c.coverageGaps.importCommand ?? '', /^npm run import:catalog -- .*STRT/);
  assert.ok(c.warnings.some((w) => /2024 catalog year/.test(w)));
});

test('comparison: completed courses whose credits or NUpath differ from the catalog', () => {
  const records: CatalogCourseRecord[] = BASE_CATALOG.courses.map((r) => {
    if (r.code === 'FINA 3303') return { ...r, hours: '3' };
    if (r.code === 'PSYC 1101') return { ...r, nupath: ['ND'] };
    return r;
  });
  records.push({ code: 'ACCT 1201', title: 'Financial Accounting and Reporting', hours: '4', prerequisites: null, source: 'test' });
  const edited = createCatalog(records, BASE_CATALOG.edition);
  const c = compareAuditToCatalog(sampleAudit(), edited, { planningTerm: PLANNING });
  const kinds = c.auditCatalogDifferences.map((d) => `${d.course} ${d.kind}`);
  assert.ok(kinds.includes('FINA 3303 CREDIT_MISMATCH'));
  assert.ok(kinds.includes('PSYC 1101 NUPATH_NOT_IN_CATALOG'));
  // ACCT is now a loaded subject, so ACCT 2301 missing from it is reported.
  assert.ok(kinds.includes('ACCT 2301 NOT_IN_CATALOG'));
  // The unchanged catalog agrees with the sample audit.
  assert.deepEqual(compare().auditCatalogDifferences, []);
});

test('comparison: chat tool and text report', () => {
  const tool = degreeAuditTools.find((t) => t.definition.name === 'compare_audit_to_catalog');
  assert.ok(tool);
  const out = tool.run({}, sampleCtx());
  assert.ok(!(out instanceof Promise));
  assert.equal(out.ok, true);
  const result = out.result as Record<string, any>;
  assert.equal(result.planning_term, 'Summer 2 2027');
  assert.equal(result.must_take[0].course, 'STRT 4501');
  assert.ok(result.can_take_now.courses.length <= 15);
  const none = tool.run({}, { ...sampleCtx(), audit: null });
  assert.ok(!(none instanceof Promise));
  assert.equal(none.ok, false);

  const view = comparisonToolView(compare(), 3);
  assert.equal((view.can_take_now as { courses: unknown[] }).courses.length, 3);
  const report = formatComparisonReport(compare());
  assert.match(report, /Must take \(1\)/);
  assert.match(report, /STRT 4501/);
});
