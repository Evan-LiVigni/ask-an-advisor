/**
 * GET /api/major/programs?q=econ → undergraduate majors from Northeastern's online catalog whose
 * names match, for the Change of major tab's "type a major" box. Nothing about the student is used.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { findPrograms } from '@/features/change-major/catalog/service';
import { jsonError } from '@/shared/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 80);
  if (!q) return NextResponse.json({ programs: [] });
  try {
    return NextResponse.json({ programs: await findPrograms(q) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return jsonError("Northeastern's online catalog couldn't be reached. Try again in a minute, or upload a what-if audit instead.", 503);
  }
}
