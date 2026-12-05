import { NextResponse, type NextRequest } from 'next/server';
import { getServerConfig } from '@/shared/server/config';
import { clearSessionCookie, jsonError, withSessionCookie } from '@/shared/server/http';
import { accountSession, sessionPayload } from '@/features/auth/account-session';
import { deleteAudit, updateAuditContext } from '@/features/auth/saved-data';
import { destroySession, updateContext } from '@/features/auth/session-store';
import { sanitizeStudentContext } from '@/shared/student-context';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The attached audit. For a signed-in person, their last saved audit is restored if memory lost it. */
export async function GET(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  const res = NextResponse.json(sessionPayload(state));
  return state.session ? withSessionCookie(res, state.session.sessionId, getServerConfig().sessionTtlMinutes * 60) : res;
}

/** Update the self-reported planning context (co-op terms, target graduation, visa status). */
export async function PATCH(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  const { session, user } = state;
  if (!session) return jsonError('Your session expired. Upload your audit again.', 404);
  let body: { context?: unknown };
  try {
    body = (await request.json()) as { context?: unknown };
  } catch {
    return jsonError('Invalid request.', 400);
  }
  updateContext(session, sanitizeStudentContext(body.context, session.audit));
  if (user && session.savedAuditId) {
    try {
      updateAuditContext(user.email, session.savedAuditId, session.context);
    } catch {
      // Saving is best-effort; the change still applies for this visit.
    }
  }
  return NextResponse.json(sessionPayload(state));
}

/** "Clear audit data": removes the audit and planning context, and the saved copy for a signed-in person. */
export async function DELETE(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  const { session, user } = state;
  if (user && session) {
    if (session.savedAuditId) {
      try {
        deleteAudit(user.email, session.savedAuditId);
      } catch {
        // Nothing saved to delete, or saving is unavailable.
      }
    }
    session.audit = null;
    session.savedAuditId = null;
    session.auditAttachedAt = null;
    session.restoreChecked = true; // don't bring another saved audit back on its own
    return NextResponse.json({ cleared: true });
  }
  destroySession(session?.sessionId);
  return clearSessionCookie(NextResponse.json({ cleared: true }));
}
