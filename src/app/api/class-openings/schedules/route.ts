import { NextResponse, type NextRequest } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { getCatalog } from '@/shared/catalog/catalog-loader';
import { accountSession } from '@/features/auth/account-session';
import { buildScheduleResponse, readScheduleRequest } from '@/features/class-openings/api';
import { classOpeningsService } from '@/features/class-openings/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/class-openings/schedules
 *   { term: "202730", prefs: { targetCredits, earliestStart, latestEnd, daysOff, allowWaitlist, campus, includeOnline },
 *     include: ["FINA 4370"], exclude: ["MKTG 2301"], fresh?: true }
 * Picks courses from the attached audit's open requirements, checks their live sections, and
 * returns a few clash-free schedule options. Only course codes are sent to Northeastern; nothing
 * about the student leaves this server.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError('Invalid request.', 400);
  }
  const req = readScheduleRequest(body);
  if (!req) return jsonError('Pick a term.', 400);
  const { session } = await accountSession(request, { create: false });
  try {
    const result = await buildScheduleResponse(req, {
      audit: session?.audit ?? null,
      context: session?.context ?? null,
      catalog: getCatalog(),
      service: classOpeningsService(),
      signal: request.signal,
    });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Schedules could not be built right now.', 503);
  }
}
