import { NextResponse, type NextRequest } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { normalizeCourseCode } from '@/shared/academic/courses';
import { classOpeningsService } from '@/features/class-openings/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/class-openings/sections?term=202730&courses=FINA3301,ECON 1116[&fresh=1]
 * Every section of up to 8 courses with live seats and waitlists (cached for three minutes).
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const term = params.get('term') ?? '';
  if (!/^\d{6}$/.test(term)) return jsonError('Pick a term.', 400);
  const courses = [...new Set((params.get('courses') ?? '').split(',').map((c) => normalizeCourseCode(c)).filter((c): c is string => c !== null))].slice(0, 8);
  if (!courses.length) return jsonError('Type a course code, such as FINA 3301.', 400);
  const service = classOpeningsService();
  try {
    const lookup = await service.lookup(term, courses, { signal: request.signal, fresh: params.get('fresh') === '1' });
    await service.addInstructors(term, lookup.courses.flatMap((c) => c.sections), request.signal);
    return NextResponse.json(lookup, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Live class data is unavailable right now.', 503);
  }
}
