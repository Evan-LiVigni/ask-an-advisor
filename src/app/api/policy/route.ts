import { NextResponse, type NextRequest } from 'next/server';
import { lookupNuPolicy, POLICY_ENTRIES } from '@/shared/policy/nu-curriculum';

export const runtime = 'nodejs';

/** GET /api/policy?q=overload — the same catalog-checked policy lookup the advisor uses. */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (!q) return NextResponse.json({ topics: POLICY_ENTRIES.map((p) => ({ id: p.id, title: p.title })) });
  return NextResponse.json(lookupNuPolicy(q.slice(0, 200)));
}
