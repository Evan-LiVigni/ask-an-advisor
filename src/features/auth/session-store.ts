/**
 * In-memory session store. Degree audits are FERPA-protected education records, so they live only
 * in this process's memory: never on disk, never in logs, wiped on "Clear audit data", after
 * SESSION_TTL_MINUTES of inactivity, or when the server restarts. The browser holds only an
 * opaque httpOnly session cookie.
 */
import { randomBytes } from 'node:crypto';
import { EMPTY_STUDENT_CONTEXT, type ChatSessionState, type ParsedDegreeAudit, type StudentContext } from '@/shared/types/audit';
import { getServerConfig } from '@/shared/server/config';

export { SESSION_COOKIE } from '@/shared/server/http';
const STORE_KEY = '__askAnAdvisorSessions';
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_LIMIT = 40;

function store(): Map<string, ChatSessionState> {
  // globalThis keeps sessions across Next.js dev hot reloads within one server process.
  const g = globalThis as unknown as Record<string, Map<string, ChatSessionState> | undefined>;
  if (!g[STORE_KEY]) g[STORE_KEY] = new Map();
  return g[STORE_KEY]!;
}

const ttlMs = (): number => getServerConfig().sessionTtlMinutes * 60_000;

export function purgeExpired(now = Date.now()): void {
  for (const [id, s] of store()) if (now - s.lastSeenAt > ttlMs()) store().delete(id);
}

export function getSession(id: string | null | undefined, now = Date.now()): ChatSessionState | null {
  purgeExpired(now);
  if (!id) return null;
  const session = store().get(id);
  if (!session) return null;
  session.lastSeenAt = now;
  return session;
}

export function getOrCreateSession(id: string | null | undefined, now = Date.now()): { session: ChatSessionState; created: boolean } {
  const existing = getSession(id, now);
  if (existing) return { session: existing, created: false };
  const session: ChatSessionState = {
    sessionId: randomBytes(32).toString('base64url'),
    audit: null,
    context: { ...EMPTY_STUDENT_CONTEXT, coopTerms: [] },
    auditAttachedAt: null,
    createdAt: now,
    lastSeenAt: now,
    requestLog: [],
  };
  store().set(session.sessionId, session);
  return { session, created: true };
}

export function attachAudit(session: ChatSessionState, audit: ParsedDegreeAudit, context: StudentContext, now = Date.now()): void {
  session.audit = audit;
  session.context = context;
  session.auditAttachedAt = now;
}

export function updateContext(session: ChatSessionState, context: StudentContext): void {
  session.context = context;
}

export function destroySession(id: string | null | undefined): void {
  if (id) store().delete(id);
}

/** Sliding-window limit per session (uploads and questions combined). */
export function allowRequest(session: ChatSessionState, now = Date.now()): boolean {
  session.requestLog = session.requestLog.filter((t) => now - t < RATE_WINDOW_MS);
  if (session.requestLog.length >= RATE_LIMIT) return false;
  session.requestLog.push(now);
  return true;
}

export function expiresAt(session: ChatSessionState): number {
  return session.lastSeenAt + ttlMs();
}
