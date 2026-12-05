import { NextResponse, type NextRequest } from 'next/server';
import { getServerConfig } from '@/shared/server/config';
import { jsonError, withSessionCookie } from '@/shared/server/http';
import { accountSession, sessionPayload } from '@/features/auth/account-session';
import { deleteAudit, openAudit } from '@/features/auth/saved-data';
import { attachAudit } from '@/features/auth/session-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST { id }: switch to one of the signed-in person's saved audits. */
export async function POST(request: NextRequest) {
  const state = await accountSession(request, { create: true });
  if (!state.user || !state.session) return jsonError('Sign in to use saved audits.', 401);
  let id: unknown;
  try {
    id = ((await request.json()) as { id?: unknown }).id;
  } catch {
    return jsonError('Invalid request.', 400);
  }
  const saved = typeof id === 'string' ? openAudit(state.user.email, id) : null;
  if (!saved) return jsonError("That saved audit isn't available.", 404);
  attachAudit(state.session, saved.audit, saved.context);
  state.session.savedAuditId = saved.id;
  const res = NextResponse.json(sessionPayload(state));
  return withSessionCookie(res, state.session.sessionId, getServerConfig().sessionTtlMinutes * 60);
}

/** DELETE ?id=...: remove one saved audit. */
export async function DELETE(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  if (!state.user) return jsonError('Sign in to use saved audits.', 401);
  const id = request.nextUrl.searchParams.get('id') ?? '';
  if (!deleteAudit(state.user.email, id)) return jsonError("That saved audit isn't available.", 404);
  if (state.session?.savedAuditId === id) {
    state.session.audit = null;
    state.session.savedAuditId = null;
    state.session.auditAttachedAt = null;
    state.session.restoreChecked = true;
  }
  return NextResponse.json(sessionPayload(state));
}
