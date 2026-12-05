/**
 * Joins the signed-in account to the in-memory session the API routes already use.
 *
 * The uploaded audit still lives in memory while the app is open (session-store.ts). For a
 * signed-in person, this also restores their most recently used saved audit when the memory copy
 * is missing: after the 60-minute timeout, a server restart, or on another visit.
 */
import { attachAudit, expiresAt, getOrCreateSession, getSession, SESSION_COOKIE } from '@/features/auth/session-store';
import { latestAudit, listAudits, rememberUser } from '@/features/auth/saved-data';
import { suggestPrompts } from '@/features/chat/suggestions';
import { getCatalog } from '@/shared/catalog/catalog-loader';
import { getServerConfig } from '@/shared/server/config';
import type { SavedAuditSummary } from '@/shared/types/chat';
import { currentUser, type SignedInUser } from '@/features/auth/user';
import type { ChatSessionState } from '@/shared/types/audit';
import { EMPTY_STUDENT_CONTEXT } from '@/shared/types/audit';

interface CookieSource {
  cookies: { get(name: string): { value: string } | undefined };
}

export interface AccountSession {
  session: ChatSessionState | null;
  user: SignedInUser | null;
  /** Saving failed (for example Node is too old for SQLite); the app keeps working without it. */
  saveProblem: string | null;
}

export async function accountSession(request: CookieSource, opts: { create: boolean }): Promise<AccountSession> {
  const user = await currentUser();
  const id = request.cookies.get(SESSION_COOKIE)?.value;
  const session = opts.create || user ? getOrCreateSession(id).session : getSession(id);
  if (!session) return { session: null, user, saveProblem: null };

  // A different person (or a signed-out browser) must never see the previous person's audit.
  const owner = user?.email ?? null;
  if ((session.ownerEmail ?? null) !== owner) {
    session.audit = null;
    session.context = { ...EMPTY_STUDENT_CONTEXT, coopTerms: [] };
    session.auditAttachedAt = null;
    session.savedAuditId = null;
    session.restoreChecked = false;
    session.ownerEmail = owner;
  }

  let saveProblem: string | null = null;
  if (user && !session.audit && !session.restoreChecked) {
    try {
      rememberUser(user.email, user.name);
      const saved = latestAudit(user.email);
      if (saved) {
        attachAudit(session, saved.audit, saved.context);
        session.savedAuditId = saved.id;
      }
    } catch (error) {
      saveProblem = error instanceof Error ? error.message : String(error);
    }
    session.restoreChecked = true;
  }
  return { session, user, saveProblem };
}

/** What GET /api/session and the other audit routes send back. */
export function sessionPayload(state: AccountSession) {
  const config = getServerConfig();
  const { session, user } = state;
  let savedAudits: SavedAuditSummary[] = [];
  let saveProblem = state.saveProblem;
  if (user) {
    try {
      savedAudits = listAudits(user.email, session?.savedAuditId ?? null);
    } catch (error) {
      saveProblem = saveProblem ?? (error instanceof Error ? error.message : String(error));
    }
  }
  return {
    hasAudit: Boolean(session?.audit),
    audit: session?.audit ?? null,
    context: session?.audit ? session.context : null,
    expiresAt: session ? expiresAt(session) : null,
    suggestions: suggestPrompts(session?.audit ?? null, session?.audit ? session.context : null, session?.audit ? getCatalog() : undefined),
    assistAvailable: config.provider === 'ollama' || Boolean(config.apiKey),
    provider: config.provider,
    signedIn: Boolean(user),
    savedAudits,
    saveProblem,
  };
}
