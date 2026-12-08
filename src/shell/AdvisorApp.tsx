'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  clearAuditData,
  deleteAllSavedData,
  deleteChat,
  deleteSavedAudit,
  fetchChat,
  fetchChats,
  fetchSession,
  openSavedAudit,
  saveStudentContext,
  uploadAudit,
  type AuditPayload,
  type SessionPayload,
} from '@/shared/client/api';
import { prettyTitle } from '@/shared/format';
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { SavedAuditSummary, SavedChatSummary } from '@/shared/types/chat';
import { AuditPanel } from '@/features/degree-audit/components/AuditPanel';
import { ChatPanel, type ChatUiMessage } from '@/features/chat/components/ChatPanel';
import { toUiMessages } from '@/features/chat/transcript';
import { UploadPanel } from '@/features/degree-audit/components/UploadPanel';
import type { AccountView } from '@/features/auth/access';
import { AccountMenu } from '@/features/auth/components/AccountMenu';
import { PastChats } from '@/features/auth/components/PastChats';
import { SavedAudits } from '@/features/auth/components/SavedAudits';
import { TransferTab } from '@/features/transfer-credit/components/TransferTab';
import { ClassOpeningsTab } from '@/features/class-openings/components/ClassOpeningsTab';
import { ChangeMajorTab } from '@/features/change-major/components/ChangeMajorTab';
import { METHODS, MethodMenu, type MethodId } from '@/shell/MethodMenu';

type Phase = 'loading' | 'upload' | 'dashboard';
type View = 'progress' | 'ask' | 'history';

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/**
 * The whole page after sign-in. Left: the degree audit. Middle: the chat. Right (signed-in users):
 * past chats. account comes from src/app/page.tsx; it's null when sign-in is turned off.
 */
export function AdvisorApp({ account = null }: { account?: AccountView }) {
  const signedIn = account?.kind === 'user';
  const [phase, setPhase] = useState<Phase>('loading');
  const [audit, setAudit] = useState<ParsedDegreeAudit | null>(null);
  const [context, setContext] = useState<StudentContext | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [assistAvailable, setAssistAvailable] = useState(false);
  const [provider, setProvider] = useState<'ollama' | 'anthropic'>('ollama');
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [tab, setTab] = useState<View>('progress');
  const [method, setMethod] = useState<MethodId>('audit');
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [assistBusy, setAssistBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Saved data (signed-in users)
  const [savedAudits, setSavedAudits] = useState<SavedAuditSummary[]>([]);
  const [chats, setChats] = useState<SavedChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [busy, setBusy] = useState(false);

  const applySession = useCallback((s: SessionPayload | AuditPayload) => {
    setAudit(s.audit);
    setContext(s.audit ? s.context : null);
    setSuggestions(s.suggestions);
    setAssistAvailable(s.assistAvailable);
    setProvider(s.provider);
    setSavedAudits(s.savedAudits ?? []);
    setSaveProblem(s.saveProblem ?? null);
  }, []);

  const refreshChats = useCallback(async () => {
    if (!signedIn) return;
    try {
      setChats(await fetchChats());
    } catch (error) {
      setSaveProblem(errorText(error, "Past chats couldn't be loaded."));
    }
  }, [signedIn]);

  useEffect(() => {
    let cancelled = false;
    fetchSession()
      .then((s) => {
        if (cancelled) return;
        applySession(s);
        // Signed-in people land on the chat with their past chats beside it, audit or not.
        setPhase(s.audit || signedIn ? 'dashboard' : 'upload');
      })
      .catch(() => !cancelled && setPhase('upload'));
    void refreshChats();
    return () => {
      cancelled = true;
    };
  }, [applySession, refreshChats, signedIn]);

  const startNewChat = useCallback(() => {
    setMessages([]);
    setChatId(null);
  }, []);

  const applyPayload = useCallback(
    (p: AuditPayload, file: File | null) => {
      applySession(p);
      startNewChat();
      setLastFile(file);
      setNotice(null);
      setTab('progress');
      setPhase('dashboard');
    },
    [applySession, startNewChat],
  );

  const handleCite = useCallback((id: string) => {
    setTab('progress');
    setMethod('audit');
    setHighlightId(id);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => document.getElementById(`audit-${id}`)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' }));
    window.setTimeout(() => setHighlightId((h) => (h === id ? null : h)), 2600);
  }, []);

  const handleClear = useCallback(async () => {
    await clearAuditData().catch(() => undefined);
    setAudit(null);
    setContext(null);
    startNewChat();
    setLastFile(null);
    setNotice(signedIn ? 'Your audit was cleared and removed from your saved audits.' : 'Your audit and planning details were cleared from the server.');
    if (signedIn) await fetchSession().then(applySession).catch(() => undefined);
    setPhase('upload');
  }, [applySession, signedIn, startNewChat]);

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
      setNotice(errorText(error, 'AI-assisted reading failed.'));
    } finally {
      setAssistBusy(false);
    }
  }, [applyPayload, context, lastFile]);

  const handleSaveContext = useCallback(async (next: StudentContext) => {
    const s = await saveStudentContext(next);
    if (s.context) setContext(s.context);
    setSuggestions(s.suggestions);
  }, []);

  /** From Class openings to the Husky Plan on the Degree audit tab. */
  const handleShowPlan = useCallback(() => {
    setMethod('audit');
    setTab('progress');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => document.getElementById('husky-plan')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }));
  }, []);

  const handleShowClassOpenings = useCallback(() => {
    setMethod('class-openings');
    setTab('progress');
  }, []);

  // ---------- saved audits and chats ----------

  const handleOpenAudit = useCallback(
    async (id: string) => {
      setBusy(true);
      try {
        const s = await openSavedAudit(id);
        applySession(s);
        startNewChat();
        setLastFile(null);
        setNotice(null);
        setTab('progress');
        setPhase('dashboard');
      } catch (error) {
        setNotice(errorText(error, "That saved audit couldn't be opened."));
      } finally {
        setBusy(false);
      }
    },
    [applySession, startNewChat],
  );

  const handleDeleteAudit = useCallback(
    async (id: string) => {
      setBusy(true);
      try {
        applySession(await deleteSavedAudit(id));
      } catch (error) {
        setNotice(errorText(error, "That saved audit couldn't be deleted."));
      } finally {
        setBusy(false);
      }
    },
    [applySession],
  );

  const handleSaved = useCallback(
    (id: string) => {
      setChatId(id);
      void refreshChats();
    },
    [refreshChats],
  );

  const handleOpenChat = useCallback(
    async (id: string) => {
      if (streaming) return;
      try {
        const chat = await fetchChat(id);
        setMessages(toUiMessages(chat.messages, chat.id) as ChatUiMessage[]);
        setChatId(chat.id);
        setTab('ask');
        if (phase !== 'dashboard') setPhase('dashboard');
      } catch (error) {
        setSaveProblem(errorText(error, "That chat couldn't be opened."));
        void refreshChats();
      }
    },
    [phase, refreshChats, streaming],
  );

  const handleDeleteChat = useCallback(
    async (id: string) => {
      try {
        await deleteChat(id);
        if (id === chatId) startNewChat();
      } catch (error) {
        setSaveProblem(errorText(error, "That chat couldn't be deleted."));
      }
      void refreshChats();
    },
    [chatId, refreshChats, startNewChat],
  );

  const handleDeleteAll = useCallback(async () => {
    try {
      await deleteAllSavedData();
      setChats([]);
      setSavedAudits([]);
      setAudit(null);
      setContext(null);
      startNewChat();
      setLastFile(null);
      setNotice('All your saved chats and audits were deleted.');
      setPhase('upload');
    } catch (error) {
      setSaveProblem(errorText(error, "Your saved data couldn't be deleted."));
    }
  }, [startNewChat]);

  const handleNewChat = useCallback(() => {
    startNewChat();
    setTab('ask');
    if (phase !== 'dashboard') setPhase('dashboard');
  }, [phase, startNewChat]);

  const program = audit ? prettyTitle(audit.header.degree ?? audit.header.majors[0] ?? 'Degree audit') : null;
  const views: View[] = signedIn ? ['progress', 'ask', 'history'] : ['progress', 'ask'];
  const toolName = method === 'audit' ? (audit ? 'Your progress' : 'Your audit') : (METHODS.find((m) => m.id === method)?.label ?? 'Tools');
  const viewName: Record<View, string> = { progress: toolName, ask: 'Ask an advisor', history: 'Past chats' };

  return (
    <div className="flex h-dvh flex-col bg-page text-text">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t-4 border-red border-b border-b-line bg-panel px-5 py-2.5">
        <div className="flex min-w-0 items-baseline gap-3">
          <span className="whitespace-nowrap font-display text-lg font-bold text-ink">Ask an Advisor</span>
          <span className="hidden truncate text-sm text-muted md:inline">{program ?? 'Degree audit assistant for Northeastern undergraduates'}</span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {phase === 'dashboard' && audit && (
            <>
              <button type="button" onClick={() => setPhase('upload')} className="rounded-md px-2.5 py-1.5 text-sm text-ink hover:bg-chip">
                Replace<span className="hidden sm:inline"> audit</span>
              </button>
              <button type="button" onClick={handleClear} className="rounded-md border border-line px-2.5 py-1.5 text-sm text-ink hover:border-red hover:text-red-ink">
                Clear<span className="hidden sm:inline"> audit</span> data
              </button>
            </>
          )}
          {account && phase === 'dashboard' && audit && <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />}
          <AccountMenu account={account} />
        </div>
      </header>

      {phase === 'loading' && <p className="p-8 text-sm text-muted">Loading…</p>}

      {phase === 'upload' && (
        <UploadPanel
          notice={notice}
          localModel={provider === 'ollama'}
          onLoaded={applyPayload}
          onCancel={() => setPhase('dashboard')}
          cancelLabel={audit ? 'Back to my current audit' : 'Skip for now and ask a general question'}
        >
          {signedIn && <SavedAudits audits={savedAudits} busy={busy} onOpen={handleOpenAudit} onDelete={handleDeleteAudit} />}
        </UploadPanel>
      )}

      {phase === 'dashboard' && (
        <>
          <nav className="flex shrink-0 border-b border-line bg-panel lg:hidden" aria-label="Views">
            {views.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                aria-current={tab === t ? 'page' : undefined}
                className={`flex-1 py-2.5 text-sm font-medium ${tab === t ? 'border-b-2 border-red text-ink' : 'text-muted'}`}
              >
                {viewName[t]}
              </button>
            ))}
          </nav>
          <main
            className={`grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] ${tab === 'progress' ? 'grid-rows-[auto_minmax(0,1fr)]' : 'grid-rows-[minmax(0,1fr)]'} lg:grid-rows-[minmax(0,1fr)] ${
              method === 'class-openings'
                ? signedIn
                  ? 'lg:grid-cols-[11rem_minmax(460px,48%)_minmax(0,1fr)_minmax(200px,14rem)]'
                  : 'lg:grid-cols-[11rem_minmax(480px,54%)_minmax(0,1fr)]'
                : signedIn
                  ? 'lg:grid-cols-[11rem_minmax(340px,34%)_minmax(0,1fr)_minmax(220px,16rem)]'
                  : 'lg:grid-cols-[11rem_minmax(380px,40%)_minmax(0,1fr)]'
            }`}
          >
            <div className={`min-h-0 min-w-0 lg:block ${tab === 'progress' ? 'block' : 'hidden'}`}>
              <MethodMenu active={method} onPick={setMethod} />
            </div>
            <section aria-label={toolName} className={`relative min-h-0 overflow-y-auto bg-panel lg:block lg:border-r lg:border-line ${tab === 'progress' ? 'block' : 'hidden'}`}>
              {method === 'transfer' ? (
                <TransferTab audit={audit} onCite={handleCite} onAuditExpired={handleExpired} />
              ) : method === 'change-major' ? (
                <ChangeMajorTab audit={audit} onCite={handleCite} onAuditExpired={handleExpired} />
              ) : method === 'class-openings' ? (
                <ClassOpeningsTab audit={audit} context={context} onSaveContext={handleSaveContext} onShowPlan={handleShowPlan} />
              ) : audit && context ? (
                <AuditPanel
                  audit={audit}
                  context={context}
                  highlightId={highlightId}
                  onCite={handleCite}
                  onSaveContext={handleSaveContext}
                  canAssist={assistAvailable && Boolean(lastFile)}
                  assistBusy={assistBusy}
                  onAssist={handleAssist}
                  onShowClassOpenings={handleShowClassOpenings}
                />
              ) : (
                <div className="p-8">
                  <h2 className="font-display text-xl font-semibold text-ink">No degree audit yet</h2>
                  <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted">
                    You can ask general questions about Northeastern policy now. Add your audit for answers about your own credits, requirements and plans.
                  </p>
                  <button type="button" onClick={() => setPhase('upload')} className="mt-5 rounded-md bg-red px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-ink">
                    Add your degree audit
                  </button>
                  {signedIn && <SavedAudits audits={savedAudits} busy={busy} onOpen={handleOpenAudit} onDelete={handleDeleteAudit} />}
                </div>
              )}
            </section>
            <section aria-label="Ask an advisor" className={`min-h-0 flex-col bg-panel lg:flex ${tab === 'ask' ? 'flex' : 'hidden'}`}>
              <ChatPanel
                audit={audit}
                messages={messages}
                setMessages={setMessages}
                suggestions={suggestions}
                onCite={handleCite}
                onAuditExpired={handleExpired}
                chatId={chatId}
                onSaved={handleSaved}
                onStreamingChange={setStreaming}
              />
            </section>
            {signedIn && (
              <section aria-label="Past chats" className={`min-h-0 bg-panel lg:block lg:border-l lg:border-line ${tab === 'history' ? 'block' : 'hidden'}`}>
                <PastChats
                  chats={chats}
                  activeId={chatId}
                  disabled={streaming}
                  problem={saveProblem}
                  onNew={handleNewChat}
                  onOpen={handleOpenChat}
                  onDelete={handleDeleteChat}
                  onDeleteAll={handleDeleteAll}
                />
              </section>
            )}
          </main>
        </>
      )}
    </div>
  );
}
