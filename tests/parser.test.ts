import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SAMPLE_AUDIT_TEXT } from '../src/features/degree-audit/sample-audit';
import { buildAuditFromLines, looksLikeDegreeAudit, NOT_AN_AUDIT_MESSAGE, parseAuditText, parseDegreeAudit } from '../src/features/degree-audit/parser';
import { htmlToText, normalizeLines, pdfItemsToLines } from '../src/features/degree-audit/parser/extract';
import { parseCourseLine } from '../src/shared/academic/courses';
import { parseCoursePatterns, patternMatches } from '../src/shared/academic/patterns';
import { parseTerm } from '../src/shared/academic/terms';
import { sampleAudit } from './helpers';

test('sample audit: credit totals reconcile and confidence is HIGH', () => {
  const audit = sampleAudit();
  assert.equal(audit.credits.required, 128);
  assert.equal(audit.credits.earned, 72);
  assert.equal(audit.credits.inProgress, 16);
  assert.equal(audit.credits.remainingAfterInProgress, 40);
  assert.equal(audit.credits.transferEarned, 16);
  assert.equal(audit.parseReport.confidence, 'HIGH');
  for (const check of audit.parseReport.checks) assert.notEqual(check.passed, false, `${check.id}: ${check.detail}`);
  assert.equal(audit.classStanding, 'JUNIOR');
  assert.equal(audit.gpa.cumulative, 3.512);
});

test('sample audit: header, concentrations, graduation status', () => {
  const { header } = sampleAudit();
  assert.deepEqual(header.concentrations, ['FINANCE', 'FINTECH', 'MARKETING']);
  assert.equal(header.programCode, 'BSBA-BOS');
  assert.deepEqual(header.expectedGraduation, { raw: 'MAY-2028', status: 'IN_PROGRESS', month: 5, year: 2028 });
  assert.equal(header.overallStatus, 'INCOMPLETE');
});

test('sample audit: NUpath status for all 13 codes', () => {
  const nupath = Object.fromEntries(sampleAudit().nupath.map((n) => [n.code, n.status]));
  assert.deepEqual(
    ['EI', 'DD', 'ER', 'WI', 'CE'].map((c) => nupath[c]),
    ['REMAINING', 'REMAINING', 'REMAINING', 'REMAINING', 'REMAINING'],
  );
  assert.equal(nupath.WD, 'IN_PROGRESS');
  for (const c of ['ND', 'IC', 'FQ', 'SI', 'AD', 'WF', 'EX']) assert.equal(nupath[c], 'SATISFIED', c);
});

test('sample audit: requirement structure, lists, and deduplicated attempts', () => {
  const audit = sampleAudit();
  const fintech = audit.requirements.find((b) => b.id === 'R09')!;
  assert.match(fintech.title, /FINTECH/);
  const electives = fintech.subRequirements[2];
  assert.equal(electives.id, 'R09.3');
  assert.equal(electives.needs?.courses, 2);
  assert.ok(electives.selectFrom.some((p) => p.kind === 'EXACT' && p.number === '4390'));
  const finance = audit.requirements.find((b) => b.id === 'R08')!;
  assert.equal(finance.subRequirements[1].selectFrom.length, 25);
  assert.ok(finance.subRequirements[1].notFrom.some((p) => p.number === '3740'));
  const psych = audit.courses.filter((c) => c.courseCode === 'PSYC 1101');
  assert.equal(psych.length, 1);
  assert.deepEqual(psych[0].nupath, ['ND', 'SI']);
});

test('HTML <pre> export parses identically to text', () => {
  const html = `<html><body><h1>Audit</h1><pre>${SAMPLE_AUDIT_TEXT.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></body></html>`;
  const audit = buildAuditFromLines(normalizeLines(htmlToText(html)), { format: 'HTML' });
  assert.equal(audit.credits.remainingAfterInProgress, 40);
  assert.equal(audit.requirements.length, sampleAudit().requirements.length);
});

test('HTML table export with status icons', () => {
  const html = `<table>
    <tr><td><img alt="NO"></td><td>TOTAL SEMESTER HOURS - 128 SH REQUIRED</td></tr>
    <tr><td></td><td>EARNED: 4.00 HOURS</td></tr>
    <tr><td></td><td>NEEDS: 124.00 HOURS</td></tr>
    <tr><td><img alt="Not Complete"></td><td>FINANCE CONCENTRATION</td></tr>
    <tr><td>+ 1) REQUIRED COURSE</td></tr>
    <tr><td>FL25</td><td>FINA3303</td><td>4.00</td><td>A-</td><td>INVESTMENTS</td></tr>
  </table>`;
  const audit = buildAuditFromLines(normalizeLines(htmlToText(html)), { format: 'HTML' });
  assert.equal(audit.requirements[0].status, 'NO');
  assert.equal(audit.requirements[0].category, 'TOTAL_HOURS');
  assert.equal(audit.requirements[1].category, 'CONCENTRATION');
  assert.equal(audit.courses[0].courseCode, 'FINA 3303');
  assert.equal(audit.credits.required, 128);
});

test('variant layout: trailing status words and title-first course lines', () => {
  const text = [
    'Program: Business Administration, BSBA',
    'Catalog Year: 2025',
    'Expected Graduation: May-2029',
    'Total Semester Hours (128 SH required)    Not Complete',
    '   Earned: 40.00 Hours',
    '   In-progress: 16.00 Hours',
    '   Needs: 72.00 Hours',
    'Finance Concentration    Not Complete',
    '      Required Course    Complete',
    '          FINA 3303  Investments  4.00  A-  Fall 2025',
    '      Finance Electives    Not Complete',
    '          Needs: 3 Courses',
    '          Select From: FINA 4219, 4220 or 4512',
  ].join('\n');
  const audit = parseAuditText(text);
  assert.equal(audit.credits.required, 128);
  assert.equal(audit.credits.remainingAfterInProgress, 72);
  const block = audit.requirements[1];
  assert.equal(block.subRequirements.length, 2);
  assert.equal(block.subRequirements[0].status, 'COMPLETE');
  assert.equal(block.subRequirements[1].needs?.courses, 3);
  assert.deepEqual(block.subRequirements[1].selectFrom.map((p) => p.number), ['4219', '4220', '4512']);
  assert.equal(audit.courses[0].term?.label, 'Fall 2025');
});

test('course lines, terms, and course-list patterns', () => {
  const line = parseCourseLine('   SP25 MATH1231   4.00 >X F    CALC FOR BUS & ECON');
  assert.equal(line?.courseCode, 'MATH 1231');
  assert.deepEqual(line?.flags, ['>X']);
  assert.equal(line?.grade, 'F');
  assert.equal(parseTerm('202510')?.label, 'Fall 2024');
  assert.equal(parseTerm('S227')?.label, 'Summer 2 2027');
  const patterns = parseCoursePatterns('FINA4XXX, MKTG 3000 TO 3999, NUPATH EI, CHEM5610-7320');
  assert.deepEqual(patterns.map((p) => p.kind), ['WILDCARD', 'RANGE', 'ATTRIBUTE', 'RANGE']);
  assert.equal(patternMatches(patterns[0], 'FINA 4390'), true);
  assert.equal(patternMatches(patterns[1], 'MKTG 3401'), true);
  assert.equal(patternMatches(patterns[2], 'PHTH 2300'), null);
  assert.equal(patternMatches(patterns[2], 'PHTH 2300', ['DD', 'EI']), true);
});

test('PDF text items rebuild into DARS lines with indentation', () => {
  const item = (str: string, x: number, y: number) => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 6 });
  const lines = pdfItemsToLines([item('NO', 50, 700), item('TOTAL SEMESTER HOURS', 74, 700), item('FL25', 104, 680), item('FINA3303', 134, 680), item('4.00', 194, 680), item('A-', 224, 680)]);
  assert.equal(lines[0], 'NO  TOTAL SEMESTER HOURS');
  assert.equal(lines[1], '         FL25 FINA3303  4.00 A-');
  assert.equal(parseCourseLine(lines[1])?.grade, 'A-');
});

const require = createRequire(path.join(process.cwd(), 'package.json'));
let hasPdfParse = true;
try {
  require.resolve('pdf-parse/lib/pdf-parse.js');
} catch {
  hasPdfParse = false;
}
const pdfFixture = path.join(process.cwd(), 'tests/fixtures/sample-audit.pdf');

test('PDF upload end to end (pdf-parse)', { skip: !hasPdfParse || !existsSync(pdfFixture) ? 'pdf-parse not installed' : false }, async () => {
  const { audit } = await parseDegreeAudit({ bytes: new Uint8Array(readFileSync(pdfFixture)), fileName: 'sample-audit.pdf' });
  assert.equal(audit.parseReport.sourceFormat, 'PDF');
  assert.equal(audit.credits.remainingAfterInProgress, 40);
  assert.equal(audit.parseReport.confidence, 'HIGH');
});

test('a file that is not a degree audit is recognized, so the app can say it cannot help', () => {
  const resume = parseAuditText('JANE DOE\njane.doe@example.com\n\nEXPERIENCE\nMarketing Intern, Acme Corp, Summer 2026\n\nSKILLS\nExcel, Python');
  assert.equal(looksLikeDegreeAudit(resume), false);
  assert.match(NOT_AN_AUDIT_MESSAGE, /doesn't look like a Northeastern degree audit/);
  assert.equal(looksLikeDegreeAudit(parseAuditText(SAMPLE_AUDIT_TEXT, { isSample: true })), true);
});
