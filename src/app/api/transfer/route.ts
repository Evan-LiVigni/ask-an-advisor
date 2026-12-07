import { NextResponse, type NextRequest } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { getCatalog } from '@/shared/catalog/catalog-loader';
import { accountSession } from '@/features/auth/account-session';
import { downloadSchool, getInstitutions, getSchool, serverLookupOptions } from '@/features/transfer-credit/database/lookup';
import { checkTransferCredit } from '@/features/transfer-credit/service';
import { findTransferEquivalents } from '@/features/transfer-credit/reverse';
import { findSchool, searchSchools } from '@/features/transfer-credit/schools';
import type { CourseClaim, Situation } from '@/features/transfer-credit/rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const SITUATIONS: readonly Situation[] = ['PLANNING', 'COMPLETED', 'INCOMING', 'EXAM'];

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

function readCourses(raw: unknown): CourseClaim[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 6).flatMap((c) => {
    if (!c || typeof c !== 'object') return [];
    const o = c as Record<string, unknown>;
    const course = text(o.course, 60);
    if (!course) return [];
    const level = text(o.level, 2)?.toUpperCase();
    return [{
      course,
      grade: text(o.grade, 4),
      term: text(o.term, 40),
      credits: num(o.credits),
      creditSystem: o.creditSystem === 'QUARTER' ? ('QUARTER' as const) : ('SEMESTER' as const),
      score: num(o.score),
      level: level === 'HL' || level === 'SL' ? level : null,
    }];
  });
}

/**
 * GET /api/transfer?q=bunker        → matching schools (type-ahead)
 * GET /api/transfer?school=011210   → that school's departments and courses
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const opts = serverLookupOptions({ signal: request.signal, budget: { remaining: 2 } });
  const list = await getInstitutions(opts);
  if (!list.institutions.length) return jsonError(list.problem?.message ?? "Northeastern's transfer database couldn't be reached.", 503);

  const code = text(params.get('school'), 20);
  if (code) {
    const institution = list.institutions.find((i) => i.code === code) ?? findSchool(code, list.institutions).match;
    if (!institution) return jsonError("That school isn't in Northeastern's Transfer Equivalency Database.", 404);
    const school = await getSchool(institution, opts);
    if (!school.record.listedOn) return jsonError(school.problem?.message ?? "That school's course list couldn't be read.", 503);
    const r = school.record;
    return NextResponse.json(
      {
        school: { code: r.code, name: r.name },
        departments: r.departments,
        courses: r.courses,
        listedOn: r.listedOn,
        departmentsSaved: Object.keys(r.departmentsRead).length,
        problem: school.problem?.message ?? null,
      },
      { headers: NO_STORE },
    );
  }

  const q = text(params.get('q'), 80) ?? '';
  return NextResponse.json({ schools: q ? searchSchools(q, list.institutions, 10) : [], listRetrieved: list.provenance.readOn }, { headers: NO_STORE });
}

/**
 * POST /api/transfer
 *   { action: "check", school, courses: [{ course, grade?, term?, credits?, creditSystem?, score?, level? }], situation?, chatQuestions? }
 *   { action: "find", schools?, group?, neuCourse?, nupath?, requirementId?, limit? }
 *   { action: "save-school", school }   reads every department of one school for offline and reverse search
 * Uses the attached audit (if any) for the audit-aware parts.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError('Invalid request.', 400);
  }
  const { session } = await accountSession(request, { create: false });
  const audit = session?.audit ?? null;
  const catalog = getCatalog();

  if (body.action === 'check') {
    const school = text(body.school, 120);
    const courses = readCourses(body.courses);
    if (!school || !courses.length) return jsonError('Choose a school and at least one course.', 400);
    const situation = SITUATIONS.includes(body.situation as Situation) ? (body.situation as Situation) : null;
    const chatQuestions = Array.isArray(body.chatQuestions) ? body.chatQuestions.map((q) => text(q, 400)).filter((q): q is string => Boolean(q)).slice(-4) : [];
    const result = await checkTransferCredit({ school, courses, situation, chatQuestions }, { audit, catalog, lookup: serverLookupOptions({ signal: request.signal }) });
    return NextResponse.json(result, { headers: NO_STORE });
  }

  if (body.action === 'find') {
    const schools = Array.isArray(body.schools) ? body.schools.map((s) => text(s, 120)).filter((s): s is string => Boolean(s)).slice(0, 5) : [];
    const result = await findTransferEquivalents(
      { schools, group: text(body.group, 60), neuCourse: text(body.neuCourse, 20), nupath: text(body.nupath, 4), requirementId: text(body.requirementId, 12), limit: num(body.limit) ?? 5 },
      { audit, catalog, lookup: serverLookupOptions({ signal: request.signal, budget: { remaining: 16 } }) },
    );
    return NextResponse.json(result, { headers: NO_STORE });
  }

  if (body.action === 'save-school') {
    const code = text(body.school, 20);
    const opts = serverLookupOptions({ signal: request.signal, budget: { remaining: 200 } });
    const list = await getInstitutions(opts);
    const institution = code ? list.institutions.find((i) => i.code === code) : undefined;
    if (!institution) return jsonError('Choose a school first.', 400);
    const res = await downloadSchool(institution, opts);
    return NextResponse.json(
      { school: { code: institution.code, name: institution.name }, departments: res.record.departments.length, read: res.read, alreadySaved: res.alreadySaved, remaining: res.remaining, problem: res.problem?.message ?? null },
      { headers: NO_STORE },
    );
  }

  return jsonError('Unknown action.', 400);
}
