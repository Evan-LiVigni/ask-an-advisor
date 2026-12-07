import { NextResponse, type NextRequest } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { accountSession } from '@/features/auth/account-session';
import { CAMPUSES } from '@/features/class-openings/api';
import { classOpeningsService, defaultTerm } from '@/features/class-openings/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/class-openings/terms → the terms Northeastern's class search lists, and the one to start on. */
export async function GET(request: NextRequest) {
  const { session } = await accountSession(request, { create: false });
  try {
    const terms = await classOpeningsService().terms(request.signal);
    if (!terms.length) return jsonError("Northeastern's class search didn't list any terms.", 503);
    const start = defaultTerm(terms, session?.context.planningTerm ?? null);
    return NextResponse.json({ terms: terms.filter((t) => !t.viewOnly || t.code === start?.code).slice(0, 6), defaultTerm: start?.code ?? null, campuses: CAMPUSES }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return jsonError(`Northeastern's class search couldn't be reached right now (${error instanceof Error ? error.message : String(error)}).`, 503);
  }
}
