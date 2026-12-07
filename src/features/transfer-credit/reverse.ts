/**
 * Reverse search: "Does Baruch have something that counts as ACCT 1201?" or "What could I take at
 * Bunker Hill this summer for my open NUpath DD?"
 *
 * Deliberately narrow, so it never dumps a thousand schools on the student:
 *  - it only searches schools the student names (up to 5) or one short named group (CUNY,
 *    Boston-area community colleges, Massachusetts state universities), never the whole database;
 *  - it returns at most 5 matches (10 if asked), best first, and says how much of each school it
 *    could search;
 *  - live reads are budgeted, reading the departments most likely to hold an equivalent first, and
 *    saved copies are used for everything else.
 */
import type { NUpathCode, ParsedDegreeAudit } from '@/shared/types/audit';
import { normalizeCourseCode } from '@/shared/academic/courses';
import { patternMatches } from '@/shared/academic/patterns';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import { prettyTitle } from '@/shared/format';
import { NUPATH_ATTRIBUTES, NUPATH_ORDER } from '@/shared/policy/nu-curriculum';
import { collectOpenItems, type OpenItem } from '@/features/degree-audit/tools/records';
import { TRANSFER_DB_URL } from '@/features/transfer-credit/database/client';
import { getDepartment, getInstitutions, getSchool, type LookupOptions, type LookupProblem } from '@/features/transfer-credit/database/lookup';
import { likelyDepartments } from '@/features/transfer-credit/courses';
import { findSchool, SCHOOL_GROUPS, schoolsInGroup } from '@/features/transfer-credit/schools';
import { viewRow, type EquivalentView } from '@/features/transfer-credit/rules';
import type { EquivalencyRow, Institution } from '@/features/transfer-credit/types';

export interface FindInput {
  /** Schools the student named (1–5). */
  schools?: string[];
  /** Or one named group: "cuny", "boston-community-colleges", "massachusetts-state-universities". */
  group?: string | null;
  /** What to find: a Northeastern course... */
  neuCourse?: string | null;
  /** ...an open NUpath attribute... */
  nupath?: string | null;
  /** ...or an open requirement on the student's audit ("R09.3"). */
  requirementId?: string | null;
  limit?: number;
}

export interface FindMatch extends EquivalentView {
  school: string;
  school_code: string;
  department: string;
  match: 'DIRECT' | 'ELECTIVE' | 'NUPATH';
}

export interface FindResult {
  ok: boolean;
  error?: string;
  looking_for: string | null;
  searched: Array<{ school: string; code: string; departments_searched: number; departments_total: number; complete: boolean; checked_on: string | null }>;
  unresolved: Array<{ asked: string; candidates: string[] }>;
  matches: FindMatch[];
  more_available: number;
  problem: LookupProblem | null;
  source: { title: string; url: string };
  note: string;
}

const MAX_NAMED = 5;
/** Groups are short hand-picked lists (CUNY has 19 schools); saved schools cost nothing to search, and live reads stay capped by LIVE_BUDGET. */
const MAX_GROUP = 20;
const LIVE_BUDGET = 16;

interface Target {
  label: string;
  /** Northeastern subjects the target belongs to, used to pick which departments to read first. */
  subjects: string[];
  title: string | null;
  test: (row: EquivalencyRow) => FindMatch['match'] | null;
}

function buildTarget(input: FindInput, audit: ParsedDegreeAudit | null, catalog: CourseCatalog): Target | string {
  if (input.neuCourse) {
    const code = normalizeCourseCode(input.neuCourse);
    if (!code) return `"${input.neuCourse}" isn't a Northeastern course code (expected something like ACCT 1201).`;
    return {
      label: code,
      subjects: [code.split(' ')[0]],
      title: catalog.get(code)?.title ?? null,
      test: (row) => (row.neu.some((n) => n.code === code) ? 'DIRECT' : null),
    };
  }
  if (input.nupath) {
    const attr = input.nupath.trim().toUpperCase() as NUpathCode;
    if (!NUPATH_ORDER.includes(attr)) return `"${input.nupath}" isn't a NUpath code (ND, EI, IC, FQ, SI, AD, DD, ER, WF).`;
    if (NUPATH_ATTRIBUTES[attr].transferEligible === false) return `${attr} can't be met with transfer credit, so there's nothing to search for.`;
    return { label: `NUpath ${attr} (${NUPATH_ATTRIBUTES[attr].shortName})`, subjects: [], title: null, test: (row) => (row.nupath.includes(attr) && !row.neu.every((n) => n.noCredit) ? 'NUPATH' : null) };
  }
  if (input.requirementId) {
    if (!audit) return 'Searching by requirement needs the student’s degree audit.';
    const item: OpenItem | undefined = collectOpenItems(audit.requirements).find((i) => i.id.toUpperCase() === input.requirementId!.trim().toUpperCase());
    if (!item) return `${input.requirementId} isn't an open requirement on the audit.`;
    const subjects = [...new Set(item.selectFrom.map((p) => p.subject).filter((s): s is string => Boolean(s)))];
    return {
      label: `${prettyTitle(item.blockTitle)}: ${prettyTitle(item.label)} [§${item.id}]`,
      subjects,
      title: null,
      test: (row) => {
        for (const n of row.neu) {
          if (!n.code || n.noCredit) continue;
          if (item.notFrom.some((p) => patternMatches(p, n.code!, row.nupath) === true)) continue;
          if (item.selectFrom.some((p) => patternMatches(p, n.code!, row.nupath) === true)) return n.elective ? 'ELECTIVE' : 'DIRECT';
        }
        return null;
      },
    };
  }
  return 'Say what to look for: a Northeastern course (neu_course), a NUpath code (nupath) or an open requirement ID (requirement_id).';
}

const RANK: Record<FindMatch['match'], number> = { DIRECT: 0, NUPATH: 1, ELECTIVE: 2 };

export async function findTransferEquivalents(input: FindInput, deps: { audit: ParsedDegreeAudit | null; catalog: CourseCatalog; lookup: LookupOptions }): Promise<FindResult> {
  const source = { title: 'NEU Transfer Equivalency Database', url: TRANSFER_DB_URL };
  const base = { looking_for: null, searched: [], unresolved: [], matches: [], more_available: 0, problem: null, source };
  const target = buildTarget(input, deps.audit, deps.catalog);
  if (typeof target === 'string') return { ok: false, error: target, note: target, ...base };

  const named = (input.schools ?? []).map((s) => s.trim()).filter(Boolean);
  if (!named.length && !input.group) {
    const note = `Name up to ${MAX_NAMED} schools to check (for example ones near home), or pick a group: ${Object.values(SCHOOL_GROUPS).map((g) => g.label).join('; ')}. This search never scans every school.`;
    return { ok: false, error: 'No schools named.', note, ...base, looking_for: target.label };
  }

  const lookup = { ...deps.lookup, budget: { remaining: Math.min(deps.lookup.budget.remaining, LIVE_BUDGET) } };
  const list = await getInstitutions(lookup);
  if (!list.institutions.length) return { ok: false, error: list.problem?.message ?? 'Institution list unavailable.', note: 'The transfer database could not be reached.', ...base, looking_for: target.label, problem: list.problem };

  const unresolved: FindResult['unresolved'] = [];
  let schools: Institution[] = [];
  if (input.group) {
    schools = schoolsInGroup(input.group, list.institutions).slice(0, MAX_GROUP);
    if (!schools.length) unresolved.push({ asked: input.group, candidates: Object.keys(SCHOOL_GROUPS) });
  }
  for (const name of named.slice(0, MAX_NAMED)) {
    const f = findSchool(name, list.institutions);
    if (f.match) schools.push(f.match);
    else unresolved.push({ asked: name, candidates: f.candidates.map((c) => c.name) });
  }
  schools = schools.filter((s, i) => schools.findIndex((x) => x.code === s.code) === i);

  const limit = Math.min(10, Math.max(1, Math.round(input.limit ?? 5)));
  const all: FindMatch[] = [];
  const searched: FindResult['searched'] = [];
  let problem: LookupProblem | null = list.problem;
  // Spread the live budget so one big school can't use it all.
  const perSchool = Math.max(2, Math.floor(lookup.budget.remaining / Math.max(1, schools.length)));

  for (const inst of schools) {
    const school = await getSchool(inst, lookup);
    let record = school.record;
    if (school.problem) problem = school.problem;
    const saved = Object.keys(record.departmentsRead);
    const likely = [...new Set(target.subjects.flatMap((subject) => likelyDepartments(subject, record.departments, target.title, record.courses)))];
    const toRead = likely.filter((d) => !saved.includes(d)).slice(0, perSchool);
    for (const d of [...new Set([...likely.filter((x) => saved.includes(x)), ...toRead])]) {
      const res = await getDepartment(record, d, lookup);
      record = res.record;
      if (res.problem) problem = res.problem;
    }
    const readDepts = Object.keys(record.departmentsRead);
    for (const row of record.rows) {
      const kind = target.test(row);
      if (kind) all.push({ ...viewRow(row, row.transferCourses[0]), together_with: row.transferMode === 'ALL' ? row.transferCourses.slice(1) : [], school: inst.name, school_code: inst.code, department: row.department, match: kind });
    }
    const dates = readDepts.map((d) => record.departmentsRead[d]).sort();
    searched.push({
      school: inst.name,
      code: inst.code,
      departments_searched: readDepts.length,
      departments_total: record.departments.length,
      complete: record.departments.length > 0 && readDepts.length >= record.departments.length,
      checked_on: dates[0] ?? null,
    });
  }

  all.sort(
    (a, b) =>
      RANK[a.match] - RANK[b.match] ||
      Number(b.current) - Number(a.current) ||
      a.together_with.length - b.together_with.length ||
      a.school.localeCompare(b.school),
  );
  // At most 3 per school, so one school with many electives doesn't crowd out the others.
  const perSchoolCount = new Map<string, number>();
  const picked: FindMatch[] = [];
  for (const m of all) {
    const n = perSchoolCount.get(m.school_code) ?? 0;
    if (n >= 3 || picked.length >= limit) continue;
    perSchoolCount.set(m.school_code, n + 1);
    picked.push(m);
  }

  const partial = searched.filter((s) => !s.complete);
  const note = [
    picked.length
      ? 'These are equivalencies on file, best first (a direct match before elective credit). Each still needs prior approval and a C or better; check the one you pick for the full verdict.'
      : `No equivalency for ${target.label} was found in the parts of these schools that were searched.`,
    partial.length
      ? `Searched only the most likely departments of ${partial.map((s) => `${s.school} (${s.departments_searched} of ${s.departments_total})`).join(', ')}. Saving the whole school makes the search complete.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  return { ok: true, looking_for: target.label, searched, unresolved, matches: picked, more_available: Math.max(0, all.length - picked.length), problem, source, note };
}
