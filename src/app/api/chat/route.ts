import { NextResponse, type NextRequest } from 'next/server';
import { friendlyError, runAdvisorTurn } from '@/features/chat/engine';
import { getCatalog } from '@/shared/catalog/catalog-loader';
import { getLlmClient } from '@/shared/llm/llm-client';
import { getServerConfig } from '@/shared/server/config';
import { jsonError, withSessionCookie } from '@/shared/server/http';
import { allowRequest } from '@/features/auth/session-store';
import { accountSession } from '@/features/auth/account-session';
import { getWhatIf } from '@/features/change-major/what-if-store';
import { addMessage, createChat, ownsChat } from '@/features/auth/saved-data';
import { AnswerRecorder } from '@/features/chat/transcript';
import type { ChatRequestBody, ChatTurn } from '@/shared/types/chat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_TURNS = 40;
const MAX_CHARS = 6000;

/** Validates the transcript and merges consecutive same-role turns (the API expects alternation). */
function validateTurns(raw: unknown): ChatTurn[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_TURNS) return null;
  const turns: ChatTurn[] = [];
  for (const t of raw) {
    if (!t || typeof t !== 'object') return null;
    const { role, content } = t as { role?: unknown; content?: unknown };
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') return null;
    const text = content.trim();
    if (!text) continue;
    if (text.length > MAX_CHARS) return null;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${text}`;
    else turns.push({ role, content: text });
  }
  return turns.length && turns[turns.length - 1].role === 'user' ? turns : null;
}

export async function POST(request: NextRequest) {
  const config = getServerConfig();
  const llm = await getLlmClient(config);
  if (!llm.ok) return jsonError(llm.message, 503);

  let body: ChatRequestBody;
  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return jsonError('Invalid request.', 400);
  }
  const turns = validateTurns(body?.messages);
  if (!turns) return jsonError(`Send 1–${MAX_TURNS} messages ending with your question, each under ${MAX_CHARS.toLocaleString()} characters.`, 400);

  const { session: maybeSession, user } = await accountSession(request, { create: true });
  const session = maybeSession!;
  if (!allowRequest(session)) return jsonError('Too many questions in a short time. Wait a few minutes and try again.', 429);
  // Signed in: bring back the what-if audit saved in their account, so compare_programs can use it after a restart.
  if (user && session.audit) getWhatIf(session.audit, { email: user.email, auditId: session.savedAuditId ?? null });

  // Signed in: add this question to their saved chat (or start one) before answering.
  const question = turns[turns.length - 1].content;
  let saved: { id: string; title: string } | null = null;
  if (user) {
    const requested = typeof body.chatId === 'string' && body.chatId ? body.chatId : null;
    try {
      if (requested && !ownsChat(user.email, requested)) return jsonError("That chat isn't available. Start a new chat.", 404);
      saved = requested ? { id: requested, title: '' } : createChat(user.email, question, session.savedAuditId ?? null, user.name);
      addMessage(user.email, saved.id, { role: 'user', content: question });
    } catch {
      saved = null; // saving is unavailable (e.g. Node too old); answer anyway
    }
  }

  const abort = new AbortController();
  request.signal.addEventListener('abort', () => abort.abort());
  const client = llm.client;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      const recorder = new AnswerRecorder();
      if (saved) send({ type: 'chat', chatId: saved.id, title: saved.title });
      try {
        for await (const event of runAdvisorTurn({
          turns,
          audit: session.audit,
          context: session.context,
          catalog: getCatalog(),
          client,
          model: config.model,
          maxTokens: config.maxTokens,
          effort: config.provider === 'anthropic' ? config.effort : null,
          signal: abort.signal,
          notice: body.expectsAudit && !session.audit ? 'AUDIT_EXPIRED' : undefined,
        })) {
          recorder.add(event);
          send(event);
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          const event = { type: 'error' as const, message: friendlyError(error) };
          recorder.add(event);
          send(event);
        }
      } finally {
        if (abort.signal.aborted) recorder.stopped();
        const answer = recorder.result();
        if (saved && user && answer) {
          try {
            addMessage(user.email, saved.id, answer);
          } catch {
            // The answer was shown; only saving it failed.
          }
        }
        try {
          controller.close();
        } catch {
          // The browser already went away.
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  const res = new NextResponse(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
  return withSessionCookie(res, session.sessionId, config.sessionTtlMinutes * 60);
}
