import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePrereqs, parsePrereqExpression, statusFromScore, unmetRequirements, type PrereqNode, type PrereqRecord } from '../src/shared/catalog/prereq-expr';
import { catalog } from './helpers';

const D = 'with a minimum grade of D-';
const rec = (code: string, status: PrereqRecord['status'], grade: string | null = null): PrereqRecord => ({ code, grade, status, termLabel: 'Fall 2026', sortKey: 2026.8, source: 'audit' });

test('";" is the loosest AND', () => {
  const tree = parsePrereqExpression(`CS 2000 ${D} or DS 2000 ${D} or FINA 4335 ${D} ; (FINA 3301 ${D} or FINA 3303 ${D} )`) as Extract<PrereqNode, { kind: 'all' }>;
  assert.equal(tree.kind, 'all');
  assert.equal(tree.items.length, 2);
  assert.equal(tree.items[0].kind, 'any');
});

test('nested alternatives flatten (FINA 4340)', () => {
  const tree = catalog.get('FINA 4340')!.prereqTree as Extract<PrereqNode, { kind: 'any' }>;
  assert.equal(tree.kind, 'any');
  assert.equal(tree.items.length, 3);
  assert.equal(tree.items[0].kind, 'all');
});

test('concurrent clause and minimum grade are captured (FINA 4335)', () => {
  const tree = catalog.get('FINA 4335')!.prereqTree as Extract<PrereqNode, { kind: 'any' }>;
  assert.deepEqual(tree.items[0], { kind: 'course', code: 'FINA 3301', minGrade: 'D-', concurrent: true });
});

test('in-progress course satisfies pending; low grade fails', () => {
  const pending = evaluatePrereqs(catalog.get('FINA 4390')!.prereqTree!, [rec('FINA 4335', 'in_progress')], null);
  assert.equal(statusFromScore(pending.score), 'SATISFIED_PENDING_IN_PROGRESS');
  const low = evaluatePrereqs(catalog.get('MKTG 3301')!.prereqTree!, [rec('MKTG 2201', 'completed', 'F')], null);
  assert.equal(statusFromScore(low.score), 'NOT_SATISFIED');
  assert.match(unmetRequirements(low)[0], /^One of: MKTG 2201/);
});

test('non-course clauses become manual checks', () => {
  const tree = parsePrereqExpression('Junior standing or permission of instructor')!;
  assert.equal(statusFromScore(evaluatePrereqs(tree, [], null).score), 'NEEDS_MANUAL_CHECK');
});

import { htmlToText } from '../src/features/degree-audit/parser/extract';
import { parseCatalogText } from '../src/shared/catalog/catalog-text';

test('catalog importer reads CourseLeaf course blocks', () => {
  const html = `<div class="courseblock"><p class="courseblocktitle"><strong>MKTG&#160;2301.  Marketing and Society.  (4 Hours)</strong></p>
    <p class="courseblockdesc">Examines the role of marketing.</p><p class="courseblockextra">Attribute(s): NUpath Societies/Institutions</p></div>
    <div class="courseblock"><p class="courseblocktitle"><strong>MKTG&#160;3301.  Marketing Management.  (4 Hours)</strong></p>
    <p class="courseblockdesc">Focuses on the marketing process.</p>
    <p class="courseblockextra">Prerequisite(s): (<a href="#">MKTG&#160;2201</a> with a minimum grade of D- or <a href="#">MKTG&#160;2209</a> with a minimum grade of D- )</p></div>`;
  const courses = parseCatalogText(htmlToText(html), 'test');
  assert.equal(courses.length, 2);
  assert.deepEqual(courses[0].nupath, ['SI']);
  assert.equal(courses[1].prerequisites, '(MKTG 2201 with a minimum grade of D- or MKTG 2209 with a minimum grade of D- )');
  assert.equal(statusFromScore(evaluatePrereqs(parsePrereqExpression(courses[1].prerequisites)!, [rec('MKTG 2201', 'completed', 'B')], null).score), 'SATISFIED');
});
