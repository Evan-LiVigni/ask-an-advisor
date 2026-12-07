/**
 * Saved audits and chats for signed-in users. Every function takes the signed-in email and only
 * ever reads or changes that person's rows, so one user can never open another's data.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { SavedAuditSummary, SavedChat, SavedChatMessage, SavedChatSummary } from '@/shared/types/chat';
import { prettyTitle } from '@/shared/format';
import { db } from '@/features/auth/db';
import { open, openJson, seal, sealJson } from '@/features/auth/vault';

/** Older audits beyond this many are deleted when a new one is saved. */
export const MAX_SAVED_AUDITS = 5;
const MAX_MESSAGE_CHARS = 40_000;

const now = () => new Date().toISOString();
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

// ---------- users ----------

export function rememberUser(email: string, name: string): void {
  const t = now();
  db()
    .prepare(
      `INSERT INTO users (email, name, created_at, last_seen_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET name = excluded.name, last_seen_at = excluded.last_seen_at`,
    )
    .run(normalizeEmail(email), name, t, t);
}

/** "Delete my data": removes the person's audits, what-if audits, chats and account row. */
export function deleteAllData(email: string): void {
  const e = normalizeEmail(email);
  const d = db();
  d.prepare('DELETE FROM messages WHERE chat_id IN (SELECT id FROM chats WHERE user_email = ?)').run(e);
  d.prepare('DELETE FROM chats WHERE user_email = ?').run(e);
  d.prepare('DELETE FROM what_if_audits WHERE user_email = ?').run(e);
  d.prepare('DELETE FROM audits WHERE user_email = ?').run(e);
  d.prepare('DELETE FROM users WHERE email = ?').run(e);
}

// ---------- audits ----------

export interface SavedAudit {
  id: string;
  audit: ParsedDegreeAudit;
  context: StudentContext;
}

const auditLabel = (audit: ParsedDegreeAudit): string => prettyTitle(audit.header.degree ?? audit.header.majors[0] ?? 'Degree audit');

/**
 * Saves an uploaded audit. Uploading the same audit again updates the saved copy instead of adding
 * another; replaceId updates a given saved audit (a re-reading of the same file).
 */
export function saveAudit(
  email: string,
  input: { audit: ParsedDegreeAudit; context: StudentContext; fileName: string | null; replaceId?: string | null },
  name = '',
): string {
  const e = normalizeEmail(email);
  rememberUser(e, name);
  const d = db();
  // Same record = same audit, whichever way it was read; the parse report can differ between readings.
  const { header, credits, gpa, requirements, courses } = input.audit;
  const fingerprint = createHash('sha256').update(JSON.stringify({ header, credits, gpa, requirements, courses })).digest('hex');
  const t = now();
  const existing = (input.replaceId ? d.prepare('SELECT id FROM audits WHERE user_email = ? AND id = ?').get(e, input.replaceId) : undefined) as { id: string } | undefined
    ?? (d.prepare('SELECT id FROM audits WHERE user_email = ? AND fingerprint = ?').get(e, fingerprint) as { id: string } | undefined);
  const id = existing?.id ?? randomUUID();
  if (existing) {
    d.prepare('UPDATE audits SET audit_sealed = ?, context_sealed = ?, label_sealed = ?, file_name = ?, fingerprint = ?, last_used_at = ? WHERE id = ? AND user_email = ?').run(
      sealJson(input.audit),
      sealJson(input.context),
      seal(auditLabel(input.audit)),
      input.fileName,
      fingerprint,
      t,
      id,
      e,
    );
  } else {
    d.prepare(
      'INSERT INTO audits (id, user_email, label_sealed, file_name, fingerprint, audit_sealed, context_sealed, uploaded_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, e, seal(auditLabel(input.audit)), input.fileName, fingerprint, sealJson(input.audit), sealJson(input.context), t, t);
  }
  const extra = d.prepare('SELECT id FROM audits WHERE user_email = ? ORDER BY last_used_at DESC, rowid DESC LIMIT -1 OFFSET ?').all(e, MAX_SAVED_AUDITS) as Array<{ id: string }>;
  for (const row of extra) {
    d.prepare('DELETE FROM what_if_audits WHERE audit_id = ? AND user_email = ?').run(row.id, e);
    d.prepare('DELETE FROM audits WHERE id = ? AND user_email = ?').run(row.id, e);
  }
  return id;
}

export function listAudits(email: string, activeId: string | null = null): SavedAuditSummary[] {
  const rows = db()
    .prepare('SELECT id, label_sealed, file_name, uploaded_at FROM audits WHERE user_email = ? ORDER BY last_used_at DESC, rowid DESC')
    .all(normalizeEmail(email)) as Array<{ id: string; label_sealed: string; file_name: string | null; uploaded_at: string }>;
  return rows.map((r) => ({ id: r.id, label: open(r.label_sealed) ?? 'Unreadable audit', fileName: r.file_name, uploadedAt: r.uploaded_at, active: r.id === activeId }));
}

/** Opens one saved audit and marks it as the one in use. Returns null if it isn't this person's or can't be read. */
export function openAudit(email: string, id: string): SavedAudit | null {
  const e = normalizeEmail(email);
  const row = db().prepare('SELECT audit_sealed, context_sealed FROM audits WHERE id = ? AND user_email = ?').get(id, e) as
    | { audit_sealed: string; context_sealed: string }
    | undefined;
  if (!row) return null;
  const audit = openJson<ParsedDegreeAudit>(row.audit_sealed);
  const context = openJson<StudentContext>(row.context_sealed);
  if (!audit || !context) return null;
  db().prepare('UPDATE audits SET last_used_at = ? WHERE id = ? AND user_email = ?').run(now(), id, e);
  return { id, audit, context };
}

/** The audit the person used most recently, to restore when they come back. */
export function latestAudit(email: string): SavedAudit | null {
  const e = normalizeEmail(email);
  const rows = db().prepare('SELECT id FROM audits WHERE user_email = ? ORDER BY last_used_at DESC, rowid DESC').all(e) as Array<{ id: string }>;
  for (const { id } of rows) {
    const found = openAudit(e, id);
    if (found) return found;
  }
  return null;
}

export function updateAuditContext(email: string, id: string, context: StudentContext): void {
  db().prepare('UPDATE audits SET context_sealed = ? WHERE id = ? AND user_email = ?').run(sealJson(context), id, normalizeEmail(email));
}

export function deleteAudit(email: string, id: string): boolean {
  const e = normalizeEmail(email);
  db().prepare('DELETE FROM what_if_audits WHERE audit_id = ? AND user_email = ?').run(id, e);
  return Number(db().prepare('DELETE FROM audits WHERE id = ? AND user_email = ?').run(id, e).changes) > 0;
}

// ---------- what-if audits (change of major) ----------

export interface SavedWhatIf {
  id: string;
  /** The saved audit it was uploaded with. */
  auditId: string;
  audit: ParsedDegreeAudit;
  fileName: string | null;
  uploadedAt: string;
}

/**
 * Saves the what-if audit uploaded with one of the person's saved audits, replacing any earlier one
 * for that audit. The file name is sealed along with the audit. Returns null if the saved audit
 * isn't this person's.
 */
export function saveWhatIf(email: string, auditId: string, input: { audit: ParsedDegreeAudit; fileName: string | null }): string | null {
  const e = normalizeEmail(email);
  const d = db();
  if (!d.prepare('SELECT 1 FROM audits WHERE id = ? AND user_email = ?').get(auditId, e)) return null;
  const existing = d.prepare('SELECT id FROM what_if_audits WHERE user_email = ? AND audit_id = ?').get(e, auditId) as { id: string } | undefined;
  const id = existing?.id ?? randomUUID();
  const sealed = sealJson({ audit: input.audit, fileName: input.fileName });
  if (existing) d.prepare('UPDATE what_if_audits SET what_if_sealed = ?, uploaded_at = ? WHERE id = ? AND user_email = ?').run(sealed, now(), id, e);
  else d.prepare('INSERT INTO what_if_audits (id, user_email, audit_id, what_if_sealed, uploaded_at) VALUES (?, ?, ?, ?, ?)').run(id, e, auditId, sealed, now());
  return id;
}

/** The person's saved what-if audits: the one for auditId first, then the rest, newest first. */
export function savedWhatIfs(email: string, auditId: string | null): SavedWhatIf[] {
  const rows = db()
    .prepare('SELECT id, audit_id, what_if_sealed, uploaded_at FROM what_if_audits WHERE user_email = ? ORDER BY (audit_id = ?) DESC, uploaded_at DESC, rowid DESC')
    .all(normalizeEmail(email), auditId ?? '') as Array<{ id: string; audit_id: string; what_if_sealed: string; uploaded_at: string }>;
  return rows.flatMap((r) => {
    const opened = openJson<{ audit: ParsedDegreeAudit; fileName: string | null }>(r.what_if_sealed);
    return opened?.audit ? [{ id: r.id, auditId: r.audit_id, audit: opened.audit, fileName: opened.fileName ?? null, uploadedAt: r.uploaded_at }] : [];
  });
}

export function deleteWhatIf(email: string, id: string): boolean {
  return Number(db().prepare('DELETE FROM what_if_audits WHERE id = ? AND user_email = ?').run(id, normalizeEmail(email)).changes) > 0;
}

// ---------- chats ----------

/** A chat's title is its first question, shortened. */
export function chatTitle(question: string): string {
  const oneLine = question.replace(/\s+/g, ' ').trim();
  return oneLine.length <= 60 ? oneLine : `${oneLine.slice(0, 57).replace(/\s+\S*$/, '')}…`;
}

export function createChat(email: string, firstQuestion: string, auditId: string | null, name = ''): { id: string; title: string } {
  const e = normalizeEmail(email);
  rememberUser(e, name);
  const id = randomUUID();
  const title = chatTitle(firstQuestion) || 'New chat';
  const t = now();
  db().prepare('INSERT INTO chats (id, user_email, audit_id, title_sealed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, e, auditId, seal(title), t, t);
  return { id, title };
}

export function ownsChat(email: string, chatId: string): boolean {
  return Boolean(db().prepare('SELECT 1 FROM chats WHERE id = ? AND user_email = ?').get(chatId, normalizeEmail(email)));
}

/** Adds a question or answer to the person's chat. Returns false if the chat isn't theirs. */
export function addMessage(email: string, chatId: string, message: Omit<SavedChatMessage, 'createdAt'>): boolean {
  const e = normalizeEmail(email);
  if (!ownsChat(e, chatId)) return false;
  const t = now();
  const body: SavedChatMessage = { ...message, content: message.content.slice(0, MAX_MESSAGE_CHARS), createdAt: t };
  db().prepare('INSERT INTO messages (chat_id, role, body_sealed, created_at) VALUES (?, ?, ?, ?)').run(chatId, message.role, sealJson(body), t);
  db().prepare('UPDATE chats SET updated_at = ? WHERE id = ? AND user_email = ?').run(t, chatId, e);
  return true;
}

export function listChats(email: string, limit = 100): SavedChatSummary[] {
  const rows = db()
    .prepare(
      `SELECT c.id, c.title_sealed, c.updated_at, (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS n
       FROM chats c WHERE c.user_email = ? ORDER BY c.updated_at DESC, c.rowid DESC LIMIT ?`,
    )
    .all(normalizeEmail(email), limit) as Array<{ id: string; title_sealed: string; updated_at: string; n: number }>;
  return rows.map((r) => ({ id: r.id, title: open(r.title_sealed) ?? 'Unreadable chat', updatedAt: r.updated_at, messageCount: Number(r.n) }));
}

export function getChat(email: string, chatId: string): SavedChat | null {
  const e = normalizeEmail(email);
  const chat = db().prepare('SELECT id, title_sealed FROM chats WHERE id = ? AND user_email = ?').get(chatId, e) as { id: string; title_sealed: string } | undefined;
  if (!chat) return null;
  const rows = db().prepare('SELECT body_sealed FROM messages WHERE chat_id = ? ORDER BY id').all(chatId) as Array<{ body_sealed: string }>;
  const messages = rows.map((r) => openJson<SavedChatMessage>(r.body_sealed)).filter((m): m is SavedChatMessage => m !== null);
  return { id: chat.id, title: open(chat.title_sealed) ?? 'Unreadable chat', messages };
}

export function deleteChat(email: string, chatId: string): boolean {
  const e = normalizeEmail(email);
  if (!ownsChat(e, chatId)) return false;
  db().prepare('DELETE FROM messages WHERE chat_id = ?').run(chatId);
  db().prepare('DELETE FROM chats WHERE id = ? AND user_email = ?').run(chatId, e);
  return true;
}
