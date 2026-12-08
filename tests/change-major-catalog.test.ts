import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countIn, parseCatalogRequirements, patternsIn } from '../src/features/change-major/catalog/requirements';
import { collegeForPath, findProgram, parseProgramIndex, searchPrograms } from '../src/features/change-major/catalog/programs';
import { catalogSourceOf, estimateWhatIf } from '../src/features/change-major/catalog/estimate';
import { catalogWhatIf, clearCatalogCache } from '../src/features/change-major/catalog/service';
import { comparePrograms, comparisonToolView } from '../src/features/change-major/compare';
import { clearWhatIf, setWhatIf } from '../src/features/change-major/what-if-store';
import { runToolSync } from '../src/features/chat/tool-registry';
import { describePattern } from '../src/shared/academic/patterns';
import { sampleAudit, sampleCtx } from './helpers';

type R = Record<string, any>;
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'catalog', name), 'utf8');
const ECON = fixture('economics-bs.html');
const PSYC = fixture('psychology-bs.html');
const INDEX = fixture('azindex.html');
const econProgram = { name: 'Economics, BS (Boston)', path: '/undergraduate/social-sciences-humanities/economics/economics-bs/' };

test('catalog: the A–Z index keeps bachelor\'s programs once each', () => {
  const list = parseProgramIndex(INDEX);
  const names = list.map((p) => p.name);
  assert.ok(names.includes('Economics, BS (Boston)'));
  assert.ok(names.includes('Business Administration, BSBA (Boston)'));
  assert.ok(names.includes('Art & Design, BFA (Boston)'), 'entities decoded');
  assert.equal(names.filter((n) => n === 'Economics, BS (Boston)').length, 1, 'index.html duplicate dropped');
  assert.ok(!names.some((n) => /Minor|MS\b|^Economics$|ECON 1115/.test(n)), 'minors, graduate programs, departments and course links are left out');
});

test('catalog: name search handles short names and ranks the plain major first', () => {
  const list = parseProgramIndex(INDEX);
  const econ = searchPrograms('econ', list).map((p) => p.name);
  assert.deepEqual(econ.slice(0, 2), ['Economics, BA (Boston)', 'Economics, BS (Boston)']);
  assert.ok(econ.includes('Computer Science and Economics, BS (Boston)'));
  assert.equal(searchPrograms('cs', list)[0].name, 'Computer Science, BSCS (Boston)');
  assert.equal(searchPrograms('data sci', list)[0].name, 'Data Science, BS (Boston)');
  assert.deepEqual(searchPrograms('zzz', list), []);
  assert.equal(findProgram(econProgram.path, list)?.name, 'Economics, BS (Boston)');
  assert.equal(findProgram('economics, bs (boston)', list)?.path, econProgram.path);
  assert.equal(findProgram('https://evil.example/undergraduate/x/', list), null);
  assert.equal(collegeForPath(econProgram.path), 'College of Social Sciences and Humanities');
});

test('catalog: counts and course patterns in list comments', () => {
  assert.deepEqual(countIn('Complete two of the following:'), { courses: 2, hours: null });
  assert.deepEqual(countIn('Complete 20 semester hours from the following courses'), { courses: null, hours: 20 });
  assert.deepEqual(countIn('2 semester hours from the following course count toward the engineering requirement:'), { courses: null, hours: 2 });
  assert.equal(countIn('Complete the following course.'), null);
  assert.deepEqual(patternsIn('ECON 1200 to ECON 1999').map(describePattern), ['ECON 1200–1999']);
  assert.deepEqual(patternsIn('CS 2300 or higher, except CS 5010').map(describePattern), ['CS 2300–9999']);
  assert.deepEqual(patternsIn('Complete five PSYC courses.').map(describePattern), ['Any PSYC']);
  assert.deepEqual(patternsIn('BIOL 1111and BIOL 1112').map(describePattern), ['BIOL 1111', 'BIOL 1112']);
});

test('catalog: Economics, BS requirements read as listed', () => {
  const r = parseCatalogRequirements(ECON)!;
  assert.equal(r.totalHours, 128);
  assert.equal(r.edition, '2026–2027');
  assert.deepEqual(r.sections.map((s) => s.title), ['Required Courses', 'Electives', 'Breadth Courses'], 'universitywide, NUpath, GPA and plan of study are skipped');
  const [required, electives, breadth] = r.sections;
  assert.equal(required.groups[0].label, 'Required Economics Courses');
  assert.equal(required.groups[0].slots.length, 6);
  assert.deepEqual(required.groups[1].slots[0].alternatives.map(describePattern), ['ECON 4692', 'ECON 4997']);
  assert.equal(electives.groups[0].kind, 'CHOOSE');
  assert.equal(electives.groups[0].needCourses, 7);
  assert.deepEqual(electives.groups[0].options.map(describePattern), ['ECON 1200–1999', 'ECON 2990–3559', 'ECON 3561–4689', 'ECON 4900–4996', 'ECON 5200–5999']);
  assert.equal(breadth.groups[0].slots.length, 1, 'MATH 1231 named again in its own title is not a second slot');
  assert.equal(breadth.groups[0].slots[0].alternatives.length, 5);
  assert.deepEqual(breadth.groups[1].slots[0].alternatives.map(describePattern), ['MISM 2510']);
  const all = JSON.stringify(r);
  assert.ok(!all.includes('9999') && !all.includes('9998') && !all.includes('9997'), 'overview and plan of study stay out');
});

test('catalog: pick lists, absorbed groups, subject electives and or-rows (Psychology, BS)', () => {
  const r = parseCatalogRequirements(PSYC)!;
  const g = (section: string, i = 0) => r.sections.find((s) => s.title === section)!.groups[i];
  assert.deepEqual(r.sections.map((s) => s.title), ['Psychology Major Requirements', 'Psychology Required Electives', 'Supporting Courses', 'Mathematics Requirement', 'Writing Requirements']);
  const major = r.sections[0].groups.map((x) => [x.label, x.kind, x.needCourses]);
  assert.deepEqual(major, [
    ['Introductory Course', 'ALL', null],
    ['Personal/Social Bases of Behavior (Area A)', 'CHOOSE', 2],
    ['Statistics', 'ALL', null],
    ['Lab Requirement', 'CHOOSE', 2],
  ]);
  assert.equal(g('Psychology Major Requirements', 2).slots.length, 1, 'a note naming PSYC 2320 adds no slot');
  assert.deepEqual(g('Psychology Major Requirements', 3).options.map(describePattern), ['PSYC 4600', 'PSYC 4604', 'PSYC 4991', 'PSYC 4971']);
  assert.deepEqual(g('Psychology Required Electives').options.map(describePattern), ['Any PSYC']);
  assert.equal(g('Psychology Required Electives').needCourses, 5);
  const cluster = g('Supporting Courses');
  assert.equal(r.sections.find((s) => s.title === 'Supporting Courses')!.groups.length, 1, 'groups under a heading-level pick list are options, not requirements');
  assert.equal(cluster.label, 'Interdisciplinary Cluster');
  assert.equal(cluster.needCourses, 3);
  assert.deepEqual(cluster.options.map(describePattern), ['EDUC 1111', 'EDUC 5503', 'PHIL 1130', 'ARTF 1200', 'BIOL 1111', 'BIOL 1112', 'ENVR 1101', 'Any PHYS']);
  assert.equal(g('Mathematics Requirement').needCourses, 1);
  const writing = g('Writing Requirements');
  assert.equal(writing.label, 'Writing Requirements');
  assert.deepEqual(writing.slots.map((s) => s.alternatives.map(describePattern)), [['ENGW 1111', 'ENGW 1102'], ['ENGW 3307', 'ENGW 3315']]);
});

test('catalog: a page without a requirements tab reads as nothing', () => {
  assert.equal(parseCatalogRequirements('<html><body><h2>Overview</h2></body></html>'), null);
});

test('catalog estimate: sample BSBA student → Economics, BS', () => {
  const current = sampleAudit();
  const whatIf = estimateWhatIf(current, econProgram, parseCatalogRequirements(ECON)!, new Date('2026-12-08T00:00:00Z'));
  assert.equal(catalogSourceOf(whatIf)?.url, `https://catalog.northeastern.edu${econProgram.path}`);
  const c = comparePrograms(current, whatIf);
  assert.equal(c.recordMatch.ratio, 1);
  assert.equal(c.whatIf.program, 'Economics, BS (Boston)');
  assert.equal(c.whatIf.college, 'College of Social Sciences and Humanities');
  assert.ok(c.whatIf.fromCatalog);
  assert.equal(c.current.fromCatalog, null);
  assert.equal(c.whatIf.credits.required, 128);
  const still = c.courses.stillCount.map((m) => m.course).sort();
  assert.deepEqual(still, ['ECON 1115', 'ECON 1116', 'MATH 1341']);
  assert.ok(c.courses.becomeElectives.some((m) => m.course === 'ACCT 1201' && m.losesProgramCredit));
  const open = Object.fromEntries(c.newProgramOpen.map((r) => [r.name, r]));
  assert.equal(open['Required Courses: Required Economics Courses'].needs, '4 courses');
  assert.deepEqual(open['Required Courses: Required Economics Courses'].options, ['ECON 2315', 'ECON 2316', 'ECON 2350', 'ECON 2560']);
  assert.equal(open['Required Courses: Senior Seminar'].options[0], 'ECON 4692 or ECON 4997');
  assert.equal(open['Electives'].needs, '7 courses');
  assert.equal(open['Electives'].estimatedSh, 28);
  assert.equal(open['Breadth Courses: Computer Science'].needs, '1 course');
  assert.ok(!open['Breadth Courses: Calculus'], 'MATH 1341 fills calculus');
  assert.equal(c.whatIf.openRequirementSh, 4 * 4 + 4 + 28 + 4);
  assert.ok(/^Estimated from Northeastern's 2026–2027 online catalog/.test(c.warnings[0]));
  assert.ok(!c.warnings.some((w) => /what-if audit uses catalog year|course attempts appear/.test(w)));
  assert.equal(c.impact.direction, 'LONGER');
  assert.match(String((comparisonToolView(c).what_if_program as R).source), /online catalog/);
});

test('catalog estimate: required courses are filled before pick lists take them', () => {
  // ECON 2315 is both a required course and inside an elective range: it must fill the required slot.
  const current = sampleAudit();
  const course = { ...current.courses.find((x) => x.courseCode === 'ECON 1115')!, key: 'ECON 2315|FL25|A', courseCode: 'ECON 2315', number: '2315', appliedTo: [] };
  const withExtra = { ...current, courses: [...current.courses, course] };
  const reqs = parseCatalogRequirements(ECON)!;
  reqs.sections[1].groups[0].options.unshift({ raw: 'ECON 2000–2999', kind: 'RANGE', subject: 'ECON', min: 2000, max: 2999 });
  const c = comparePrograms(withExtra, estimateWhatIf(withExtra, econProgram, reqs));
  const moved = c.courses.stillCount.find((m) => m.course === 'ECON 2315')!;
  assert.deepEqual(moved.whatIfRoles.map((r) => r.name), ['Required Courses: Required Economics Courses']);
});

test('catalog service: picks the program from the index, then reads its page', async () => {
  clearCatalogCache();
  const fetched: string[] = [];
  const fake = async (path: string) => {
    fetched.push(path);
    if (path === '/azindex/') return INDEX;
    if (path === econProgram.path) return ECON;
    if (path.includes('psychology')) return '<html><body>no tabs</body></html>';
    throw new Error('offline');
  };
  const ok = await catalogWhatIf(sampleAudit(), econProgram.path, fake);
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.program.name, 'Economics, BS (Boston)');
  const again = await catalogWhatIf(sampleAudit(), 'Economics, BS (Boston)', fake);
  assert.equal(again.ok, true);
  assert.deepEqual(fetched, ['/azindex/', econProgram.path], 'index and page are cached');

  const unknown = await catalogWhatIf(sampleAudit(), '/undergraduate/not/listed/', fake);
  assert.deepEqual(unknown.ok ? null : unknown.status, 404);
  const unreadable = await catalogWhatIf(sampleAudit(), 'Psychology, BS (Boston)', fake);
  assert.deepEqual(unreadable.ok ? null : unreadable.status, 422);
  const offline = await catalogWhatIf(sampleAudit(), 'Data Science, BS (Boston)', fake);
  assert.deepEqual(offline.ok ? null : offline.status, 503);

  clearCatalogCache();
  const down = await catalogWhatIf(sampleAudit(), econProgram.path, async () => {
    throw new Error('offline');
  });
  assert.deepEqual(down.ok ? null : down.status, 503);
  clearCatalogCache();
});

test('catalog estimate: the chat tool says it is an estimate', () => {
  const ctx = sampleCtx();
  const whatIf = estimateWhatIf(ctx.audit!, econProgram, parseCatalogRequirements(ECON)!);
  setWhatIf(ctx.audit!, { audit: whatIf, fileName: 'Catalog: Economics, BS (Boston)', attachedAt: Date.now() });
  try {
    const out = runToolSync('compare_programs', {}, ctx) as R;
    assert.equal(out.ok, true);
    assert.match(String(out.result.what_if_program.source), /online catalog/);
    assert.ok(out.result.warnings.some((w: string) => /Estimated from/.test(w)));
  } finally {
    clearWhatIf(ctx.audit!);
  }
});

test('catalog: concentrations and program options are skipped, except the plain major and supporting courses', () => {
  const r = parseCatalogRequirements(fixture('options-ba.html'))!;
  assert.equal(r.totalHours, 133);
  assert.deepEqual(r.sections.map((s) => s.title), ['Core Courses', 'Supporting Courses', 'Experiential Learning Requirement', 'Electives', 'Philosophy Major (No Concentration)']);
  const experiential = r.sections[2].groups;
  assert.equal(experiential.length, 1, 'a "complete one … from the following" paragraph makes the lists below it one pick list');
  assert.equal(experiential[0].needCourses, 1);
  assert.deepEqual(experiential[0].options.map(describePattern), ['ENGL 3340', 'ENGL 3375', 'ENGL 2600']);
  const core = r.sections[0].groups[0];
  assert.deepEqual(core.slots.map((s) => [s.alternatives.map(describePattern).join('/'), s.hours]), [['PHIL 1101', 4], ['CS 2000', 4], ['CS 2000', 4], ['CS 2001', 1]], 'a course and its lab split the row\'s 5 SH');
  const electives = r.sections[3].groups;
  assert.equal(electives.length, 1, 'general-elective hours are not a program requirement');
  assert.equal(electives[0].needCourses, 2);
  assert.equal(r.sections[4].groups[0].needCourses, 4);
  const all = JSON.stringify(r);
  assert.ok(!/CS 4100|POLS|PHIL 4000|ZZZZ/.test(all), 'concentrations, optional lists and the footer stay out');
});
