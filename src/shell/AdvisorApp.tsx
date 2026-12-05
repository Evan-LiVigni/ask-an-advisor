'use client';

import { useCallback, useEffect, useState } from 'react';
import { clearAuditData, fetchSession, saveStudentContext, uploadAudit, type AuditPayload } from '@/shared/client/api';
import { prettyTitle } from '@/shared/format';
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import { AuditPanel } from '@/features/degree-audit/components/AuditPanel';
import { ChatPanel, type ChatUiMessage } from '@/features/chat/components/ChatPanel';
import { UploadPanel } from '@/features/degree-audit/components/UploadPanel';
import type { AccountView } from '@/features/auth/access';
import { AccountMenu } from '@/features/auth/components/AccountMenu';

type Phase = 'loading' | 'upload' | 'dashboard';

/** account: who's signed in (from src/app/page.tsx), or null when sign-in is turned off. */
export function AdvisorApp({ account = null }: { account?: AccountView }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [audit, setAudit] = useState<ParsedDegreeAudit | null>(null);
  const [context, setContext] = useState<StudentContext | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [assistAvailable, setAssistAvailable] = useState(false);
  const [provider, setProvider] = useState<'ollama' | 'anthropic'>('ollama');
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [tab, setTab] = useState<'progress' | 'ask'>('progress');
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [assistBusy, setAssistBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSession()
      .then((s) => {
        if (cancelled) return;
        setAssistAvailable(s.assistAvailable);
        setProvider(s.provider);
        setSuggestions(s.suggestions);
        if (s.audit && s.context) {
          setAudit(s.audit);
          setContext(s.context);
          setPhase('dashboard');
        } else {
          setPhase('upload');
        }
      })
      .catch(() => !cancelled && setPhase('upload'));
    return () => {
      cancelled = true;
    };
  }, []);

  const applyPayload = useCallback((p: AuditPayload, file: File | null) => {
    setAudit(p.audit);
    setContext(p.context);
    setSuggestions(p.suggestions);
    setAssistAvailable(p.assistAvailable);
    setProvider(p.provider);
    setMessages([]);
    setLastFile(file);
    setNotice(null);
    setTab('progress');
    setPhase('dashboard');
  }, []);

  const handleCite = useCallback((id: string) => {
    setTab('progress');
    setHighlightId(id);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => document.getElementById(`audit-${id}`)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' }));
    window.setTimeout(() => setHighlightId((h) => (h === id ? null : h)), 2600);
  }, []);

  const handleClear = useCallback(async () => {
    await clearAuditData().catch(() => undefined);
    setAudit(null);
    setContext(null);
    setMessages([]);
    setLastFile(null);
    setNotice('Your audit and planning details were cleared from the server.');
    setPhase('upload');
  }, []);

  const handleExpired = useCallback(() => {
    setAudit(null);
    setContext(null);
    setNotice('Your session expired, so your audit was cleared. Upload it again to keep going.');
    setPhase('upload');
  }, []);

  const handleAssist = useCallback(async () => {
    if (!lastFile || !context) return;
    setAssistBusy(true);
    try {
      applyPayload(await uploadAudit({ file: lastFile, assist: true, context }), lastFile);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'AI-assisted reading failed.');
    } finally {
      setAssistBusy(false);
    }
  }, [applyPayload, context, lastFile]);

  const handleSaveContext = useCallback(async (next: StudentContext) => {
    const s = await saveStudentContext(next);
    if (s.context) setContext(s.context);
    setSuggestions(s.suggestions);
  }, []);

  const program = audit ? prettyTitle(audit.header.degree ?? audit.header.majors[0] ?? 'Degree audit') : null;

  return (
    <div className="flex h-dvh flex-col bg-page text-text">
      <header className="flex shrink-0 items-center justify-between gap-4 border-t-4 border-red border-b border-b-line bg-panel px-5 py-2.5">
        <div className="flex min-w-0 items-baseline gap-3">
          <span className="whitespace-nowrap font-display text-lg font-bold text-ink">Ask an Advisor</span>
          <span className="hidden truncate text-sm text-muted md:inline">{program ?? 'Degree audit assistant for Northeastern undergraduates'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {phase === 'dashboard' && (
            <>
              <button type="button" onClick={() => setPhase('upload')} className="rounded-md px-2.5 py-1.5 text-sm text-ink hover:bg-chip">
                Replace<span className="hidden sm:inline"> audit</span>
              </button>
              <button type="button" onClick={handleClear} className="rounded-md border border-line px-2.5 py-1.5 text-sm text-ink hover:border-red hover:text-red-ink">
                Clear<span className="hidden sm:inline"> audit</span> data
              </button>
            </>
          )}
          {account && phase === 'dashboard' && <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />}
          <AccountMenu account={account} />
        </div>
      </header>

      {phase === 'loading' && <p className="p-8 text-sm text-muted">Loading…</p>}

      {phase === 'upload' && (
        <UploadPanel
          notice={notice}
          localModel={provider === 'ollama'}
          onLoaded={applyPayload}
          onCancel={audit ? () => setPhase('dashboard') : undefined}
        />
      )}

      {phase === 'dashboard' && audit && context && (
        <>
          <nav className="flex shrink-0 border-b border-line bg-panel lg:hidden" aria-label="Views">
            {(['progress', 'ask'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                aria-current={tab === t ? 'page' : undefined}
                className={`flex-1 py-2.5 text-sm font-medium ${tab === t ? 'border-b-2 border-red text-ink' : 'text-muted'}`}
              >
                {t === 'progress' ? 'Your progress' : 'Ask an advisor'}
              </button>
            ))}
          </nav>
          <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(440px,46%)_1fr]">
            <section aria-label="Degree audit summary" className={`min-h-0 overflow-y-auto bg-panel lg:block lg:border-r lg:border-line ${tab === 'progress' ? 'block' : 'hidden'}`}>
              <AuditPanel
                audit={audit}
                context={context}
                highlightId={highlightId}
                onCite={handleCite}
                onSaveContext={handleSaveContext}
                canAssist={assistAvailable && Boolean(lastFile)}
                assistBusy={assistBusy}
                onAssist={handleAssist}
              />
            </section>
            <section aria-label="Ask an advisor" className={`min-h-0 flex-col bg-panel lg:flex ${tab === 'ask' ? 'flex' : 'hidden'}`}>
              <ChatPanel audit={audit} messages={messages} setMessages={setMessages} suggestions={suggestions} onCite={handleCite} onAuditExpired={handleExpired} />
            </section>
          </main>
        </>
      )}
    </div>
  );
}
