import { NextResponse, type NextRequest } from 'next/server';
import { suggestPrompts } from '@/features/chat/suggestions';
import { getCatalog } from '@/shared/catalog/catalog-loader';
import { getServerConfig } from '@/shared/server/config';
import { clearSessionCookie, jsonError, withSessionCookie } from '@/shared/server/http';
import { destroySession, expiresAt, getSession, SESSION_COOKIE, updateContext } from '@/features/auth/session-store';
import { sanitizeStudentContext } from '@/shared/student-context';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const config = getServerConfig();
  const session = getSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    return NextResponse.json({ hasAudit: false, audit: null, context: null, expiresAt: null, suggestions: suggestPrompts(null, null), assistAvailable: config.provider === 'ollama' || Boolean(config.apiKey), provider: config.provider });
  }
  const res = NextResponse.json({
    hasAudit: Boolean(session.audit),
    audit: session.audit,
    context: session.context,
    expiresAt: expiresAt(session),
    suggestions: suggestPrompts(session.audit, session.context, getCatalog()),
    assistAvailable: config.provider === 'ollama' || Boolean(config.apiKey),
    provider: config.provider,
  });
  return withSessionCookie(res, session.sessionId, config.sessionTtlMinutes * 60);
}

/** Update the self-reported planning context (co-op terms, target graduation, visa status). */
export async function PATCH(request: NextRequest) {
  const session = getSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return jsonError('Your session expired. Upload your audit again.', 404);
  let body: { context?: unknown };
  try {
    body = (await request.json()) as { context?: unknown };
  } catch {
    return jsonError('Invalid request.', 400);
  }
  updateContext(session, sanitizeStudentContext(body.context, session.audit));
  const config = getServerConfig();
  return NextResponse.json({
    hasAudit: Boolean(session.audit),
    audit: session.audit,
    context: session.context,
    expiresAt: expiresAt(session),
    suggestions: suggestPrompts(session.audit, session.context, getCatalog()),
    assistAvailable: config.provider === 'ollama' || Boolean(config.apiKey),
    provider: config.provider,
  });
}

/** "Clear audit data": removes the audit, planning context, and session immediately. */
export async function DELETE(request: NextRequest) {
  destroySession(request.cookies.get(SESSION_COOKIE)?.value);
  return clearSessionCookie(NextResponse.json({ cleared: true }));
}
