/** Browser-side API client. Same-origin requests; the session lives in an httpOnly cookie. */
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { ChatRequestBody, SavedAuditSummary, SavedChat, SavedChatSummary, StreamEvent } from '@/shared/types/chat';

export interface SessionPayload {
  hasAudit: boolean;
  audit: ParsedDegreeAudit | null;
  context: StudentContext | null;
  expiresAt: number | null;
  suggestions: string[];
  assistAvailable: boolean;
  provider: 'ollama' | 'anthropic';
  /** Signed in with Google: audits and chats are saved to the account. */
  signedIn: boolean;
  savedAudits: SavedAuditSummary[];
  /** Why saving isn't working, if it isn't. */
  saveProblem: string | null;
}

export interface AuditPayload {
  audit: ParsedDegreeAudit;
  context: StudentContext;
  expiresAt: number;
  suggestions: string[];
  assistAvailable: boolean;
  provider: 'ollama' | 'anthropic';
  signedIn: boolean;
  savedAudits: SavedAuditSummary[];
  saveProblem: string | null;
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? `Request failed (${res.status}).`;
  } catch {
    return `Request failed (${res.status}).`;
  }
}

export async function uploadAudit(input: { file?: File | null; text?: string; sample?: boolean; assist?: boolean; context?: Partial<StudentContext> }): Promise<AuditPayload> {
  const form = new FormData();
  if (input.file) form.append('file', input.file);
  if (input.text) form.append('text', input.text);
  if (input.sample) form.append('sample', '1');
  if (input.assist) form.append('assist', '1');
  if (input.context) form.append('context', JSON.stringify(input.context));
  const res = await fetch('/api/parse-audit', { method: 'POST', body: form, credentials: 'same-origin' });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as AuditPayload;
}

export async function fetchSession(): Promise<SessionPayload> {
  const res = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as SessionPayload;
}

export async function saveStudentContext(context: StudentContext): Promise<SessionPayload> {
  const res = await fetch('/api/session', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context }),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as SessionPayload;
}

export async function clearAuditData(): Promise<void> {
  await fetch('/api/session', { method: 'DELETE', credentials: 'same-origin' });
}

/** Streams NDJSON events from POST /api/chat. */
export async function streamChat(body: ChatRequestBody, onEvent: (event: StreamEvent) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
    credentials: 'same-origin',
  });
  if (!res.ok || !res.body) throw new Error(await readError(res));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const emit = (line: string) => {
    if (!line.trim()) return;
    try {
      onEvent(JSON.parse(line) as StreamEvent);
    } catch {
      // Skip a malformed line rather than failing the whole answer.
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      emit(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  }
  emit(buffer);
}

// ---------- saved audits and chats (signed-in users) ----------

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as T;
}

export const openSavedAudit = async (id: string): Promise<SessionPayload> =>
  json(await fetch('/api/audits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), credentials: 'same-origin' }));

export const deleteSavedAudit = async (id: string): Promise<SessionPayload> =>
  json(await fetch(`/api/audits?id=${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' }));

export const fetchChats = async (): Promise<SavedChatSummary[]> =>
  (await json<{ chats: SavedChatSummary[] }>(await fetch('/api/chats', { credentials: 'same-origin', cache: 'no-store' }))).chats;

export const fetchChat = async (id: string): Promise<SavedChat> =>
  json(await fetch(`/api/chats/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store' }));

export async function deleteChat(id: string): Promise<void> {
  await json(await fetch(`/api/chats/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' }));
}

export async function deleteAllSavedData(): Promise<void> {
  await json(await fetch('/api/account', { method: 'DELETE', credentials: 'same-origin' }));
}
