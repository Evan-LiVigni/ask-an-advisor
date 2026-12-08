'use client';

import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type KeyboardEvent, type ReactNode, type SetStateAction } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { streamChat } from '@/shared/client/api';
import { CITE_PREFIX, citationLabels, citedSourceNumbers, linkCitations, linkSources, SOURCE_TITLE_PREFIX } from '@/features/chat/citations';
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import type { AnswerVerification, EscalationFlag, WebSource } from '@/shared/types/chat';

export interface ChatUiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tools: Array<{ id: string; label: string; summary?: string; ok?: boolean; done: boolean }>;
  flags: EscalationFlag[];
  verification?: AnswerVerification;
  /** Web pages the search returned for this answer, numbered as the answer cites them. */
  sources?: WebSource[];
  error?: string;
  pending?: boolean;
}

interface Props {
  audit: ParsedDegreeAudit | null;
  messages: ChatUiMessage[];
  setMessages: Dispatch<SetStateAction<ChatUiMessage[]>>;
  suggestions: string[];
  onCite: (id: string) => void;
  onAuditExpired: () => void;
  /** Saved chat these messages belong to (signed-in users), or null for a new one. */
  chatId?: string | null;
  /** The server saved this question to a chat (new or existing), and again once the answer is saved. */
  onSaved?: (chatId: string) => void;
  onStreamingChange?: (streaming: boolean) => void;
  /** id for the question box; give each chat on the page its own (default "ask"). */
  inputId?: string;
}

let counter = 0;
const uid = () => `m${Date.now().toString(36)}${(counter += 1)}`;

export function ChatPanel({ audit, messages, setMessages, suggestions, onCite, onAuditExpired, chatId = null, onSaved, onStreamingChange, inputId = 'ask' }: Props) {
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const labels = useMemo(() => citationLabels(audit), [audit]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const update = (id: string, fn: (m: ChatUiMessage) => ChatUiMessage) => setMessages((prev) => prev.map((m) => (m.id === id ? fn(m) : m)));

  async function send(text: string) {
    const question = text.trim();
    if (!question || streaming) return;
    const user: ChatUiMessage = { id: uid(), role: 'user', content: question, tools: [], flags: [] };
    const assistantId = uid();
    const history = [...messages.filter((m) => !m.pending && m.content.trim()), user].map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, user, { id: assistantId, role: 'assistant', content: '', tools: [], flags: [], pending: true }]);
    setDraft('');
    setStreaming(true);
    onStreamingChange?.(true);
    let savedTo: string | null = null;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamChat(
        { messages: history, expectsAudit: Boolean(audit), chatId },
        (event) => {
          switch (event.type) {
            case 'chat':
              savedTo = event.chatId;
              onSaved?.(event.chatId);
              break;
            case 'meta':
              if (event.notice === 'AUDIT_EXPIRED') onAuditExpired();
              break;
            case 'text':
              update(assistantId, (m) => ({ ...m, content: m.content + event.delta }));
              break;
            case 'tool_start':
              update(assistantId, (m) => ({ ...m, tools: [...m.tools, { id: event.id, label: event.label, done: false }] }));
              break;
            case 'tool_end':
              update(assistantId, (m) => ({ ...m, tools: m.tools.map((t) => (t.id === event.id ? { ...t, done: true, ok: event.ok, summary: event.summary } : t)) }));
              break;
            case 'sources':
              update(assistantId, (m) => ({ ...m, sources: [...(m.sources ?? []), ...event.sources] }));
              break;
            case 'escalation':
              update(assistantId, (m) => ({ ...m, flags: [...m.flags, ...event.flags.filter((f) => !m.flags.some((x) => x.id === f.id))] }));
              break;
            case 'verification':
              update(assistantId, (m) => ({ ...m, verification: event.result }));
              break;
            case 'error':
              update(assistantId, (m) => ({ ...m, error: event.message }));
              break;
            case 'done':
              break;
          }
        },
        controller.signal,
      );
    } catch (error) {
      const stopped = controller.signal.aborted;
      update(assistantId, (m) => ({ ...m, error: stopped ? (m.content ? undefined : 'Stopped.') : error instanceof Error ? error.message : 'Something went wrong.' }));
    } finally {
      update(assistantId, (m) => ({ ...m, pending: false }));
      setStreaming(false);
      onStreamingChange?.(false);
      abortRef.current = null;
      if (savedTo) onSaved?.(savedTo);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  }

  return (
    <>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-8">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-xl pt-4">
            <h2 className="font-display text-xl font-semibold text-ink">{audit ? 'Ask about your degree' : 'Ask about Northeastern policy'}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {audit
                ? 'Answers come from your audit, with the section cited. Credit math and prerequisites are calculated, not estimated.'
                : 'Upload your audit for answers about your own record.'}
            </p>
            <ul className="mt-5 divide-y divide-line overflow-hidden rounded-lg border border-line">
              {suggestions.map((s) => (
                <li key={s}>
                  <button type="button" onClick={() => void send(s)} className="w-full px-4 py-3 text-left text-sm text-ink hover:bg-chip">
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl">
            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="mb-6 flex justify-end">
                  <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-chip px-4 py-2.5 text-[15px] text-ink">{m.content}</p>
                </div>
              ) : (
                <AssistantMessage key={m.id} m={m} labels={labels} onCite={onCite} />
              ),
            )}
          </div>
        )}
      </div>

      {messages.length > 0 && !streaming && suggestions.length > 0 && (
        <div className="flex shrink-0 gap-2 overflow-x-auto px-5 pb-2 sm:px-8">
          {suggestions.slice(0, 4).map((s) => (
            <button key={s} type="button" onClick={() => void send(s)} className="shrink-0 rounded-full border border-line px-3 py-1 text-xs text-ink hover:border-ink">
              {s}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={onSubmit} className="relative shrink-0 border-t border-line px-5 pb-3 pt-3 sm:px-8">
        <div className="mx-auto flex max-w-2xl items-end gap-2">
          <label htmlFor={inputId} className="sr-only">
            Ask a question about your degree
          </label>
          <textarea
            id={inputId}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            maxLength={6000}
            placeholder={audit ? 'Ask about credits, requirements, prerequisites, or a term plan' : 'Ask about a Northeastern policy'}
            className="min-h-[3rem] flex-1 resize-none rounded-lg border border-line bg-panel px-3.5 py-2.5 text-[15px] text-ink placeholder:text-muted/80"
          />
          {streaming ? (
            <button type="button" onClick={() => abortRef.current?.abort()} className="rounded-lg border border-ink px-4 py-2.5 text-sm font-semibold text-ink">
              Stop
            </button>
          ) : (
            <button type="submit" disabled={!draft.trim()} className="rounded-lg bg-red px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-50">
              Ask
            </button>
          )}
        </div>
        <p className="mx-auto mt-2 max-w-2xl text-xs text-muted">Unofficial planning aid. Confirm decisions with your assigned academic advisor before you register.</p>
      </form>
    </>
  );
}

function AssistantMessage({ m, labels, onCite }: { m: ChatUiMessage; labels: Map<string, string>; onCite: (id: string) => void }) {
  const markdown = useMemo(() => linkSources(linkCitations(m.content, labels), m.sources ?? []), [m.content, labels, m.sources]);
  const cited = useMemo(() => {
    const numbers = citedSourceNumbers(m.content);
    return (m.sources ?? []).filter((s) => numbers.includes(s.n)).sort((a, b) => a.n - b.n);
  }, [m.content, m.sources]);
  return (
    <article className="mb-9" aria-busy={m.pending || undefined}>
      {m.tools.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-1.5" aria-label="Calculations run for this answer">
          {m.tools.map((t) => (
            <li key={t.id} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted">
              <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${!t.done ? 'animate-pulse bg-muted motion-reduce:animate-none' : t.ok === false ? 'bg-red' : 'bg-ink'}`} />
              {t.done && t.summary ? t.summary : t.label}
            </li>
          ))}
        </ul>
      )}
      {m.flags.length > 0 && <EscalationCallout flags={m.flags} />}
      {m.pending && !m.content && !m.tools.length && <p className="text-sm text-muted">Reading your audit…</p>}
      {m.content && (
        <div className="advisor-md">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, title, children }: { href?: string; title?: string; children?: ReactNode }) =>
                href?.startsWith(CITE_PREFIX) ? (
                  <button type="button" className="cite-chip" onClick={() => onCite(href.slice(CITE_PREFIX.length))}>
                    {children}
                  </button>
                ) : title?.startsWith(SOURCE_TITLE_PREFIX) ? (
                  <a className="source-chip" href={href} target="_blank" rel="noreferrer noopener" title={title.slice(SOURCE_TITLE_PREFIX.length)}>
                    {children}
                  </a>
                ) : (
                  <a href={href} target="_blank" rel="noreferrer noopener">
                    {children}
                  </a>
                ),
              table: ({ children }: { children?: ReactNode }) => (
                <div className="md-table">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {markdown}
          </ReactMarkdown>
        </div>
      )}
      {cited.length > 0 && <SourceList sources={cited} />}
      {m.error && <p className="mt-2 text-sm text-red-ink">{m.error}</p>}
      {m.verification && !m.pending && <VerificationNote v={m.verification} />}
    </article>
  );
}

function savedOn(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : ` · saved ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

function SourceList({ sources }: { sources: WebSource[] }) {
  return (
    <section className="mt-4 border-t border-line pt-3" aria-label="Pages this answer cites">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Sources</p>
      <ol className="mt-1.5 space-y-1 text-sm">
        {sources.map((s) => (
          <li key={s.n} className="flex gap-2">
            <span className="w-5 shrink-0 text-right text-muted">{s.n}.</span>
            <span>
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-red-ink underline underline-offset-2">
                {s.title}
              </a>
              <span className="text-xs text-muted">
                {' '}
                {s.site}
                {savedOn(s.scraped)}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function EscalationCallout({ flags }: { flags: EscalationFlag[] }) {
  return (
    <aside className="mb-4 rounded-lg border border-red/35 bg-red-wash px-4 py-3" aria-label="Needs sign-off from a person">
      <p className="text-sm font-semibold text-red-ink">Confirm with a person before you act on this</p>
      <ul className="mt-1.5 space-y-1.5 text-sm text-text">
        {flags.map((f) => (
          <li key={f.id}>
            <span className="font-medium text-ink">{f.title}.</span> {f.reason} <span className="text-muted">{f.contact}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function VerificationNote({ v }: { v: AnswerVerification }) {
  const issues = [
    ...v.courseCodes.unverified.map((c) => `${c} isn't on your audit or in the loaded catalog`),
    ...v.creditFigures.unverified.map((f) => `${f} didn't come from your audit or a calculation`),
    ...v.citations.invalid.map((c) => `§${c} isn't a section of your audit`),
    ...(v.sources?.invalid ?? []).map((n) => `source ${n} isn't a page the search returned`),
  ];
  if (issues.length) {
    return <p className="mt-3 rounded-md border border-red/35 px-3 py-2 text-xs text-red-ink">Couldn’t verify: {issues.join('; ')}. Double-check before relying on it.</p>;
  }
  const pages = v.sources?.count ?? 0;
  const checked = v.courseCodes.checked + v.creditFigures.checked + v.citations.count + pages;
  if (!checked) return null;
  return (
    <p className="mt-3 text-xs text-muted">
      ✓ Checked against your audit: {v.courseCodes.checked} course {v.courseCodes.checked === 1 ? 'code' : 'codes'}, {v.creditFigures.checked} credit {v.creditFigures.checked === 1 ? 'figure' : 'figures'}, {v.citations.count} {v.citations.count === 1 ? 'citation' : 'citations'}
      {pages > 0 && `, ${pages} web ${pages === 1 ? 'page' : 'pages'} cited`}.
    </p>
  );
}
