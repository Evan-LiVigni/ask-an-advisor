'use client';

/**
 * The Change of major tab (item 4). Top to bottom:
 *  1. Type a major's name for a quick estimate from the online catalog, or upload a what-if audit
 *     (myPAWS "Select a Different Program") for the exact answer, or load the sample one when the
 *     sample audit is open.
 *  2. The comparison: how much longer the switch takes, credits side by side, which courses still
 *     count, which drop to general electives, what the new program still needs, and which current
 *     requirements the student would leave behind. Everything comes from /api/major, which reads
 *     both audits; nothing here calculates.
 *  3. Ask the advisor: the same AI advisor as the main chat, started with switch questions. It calls
 *     compare_programs and raises the change-of-major advisor flag.
 *
 * Wiring (src/shell): <ChangeMajorTab audit={audit} onCite={handleCite} onAuditExpired={handleExpired} />
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChatPanel, type ChatUiMessage } from '@/features/chat/components/ChatPanel';
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import type { CourseMove, MajorPayload, OpenRequirement, ProgramComparison } from '@/features/change-major/types';
import { estimateFromCatalog, fetchComparison, removeWhatIf, searchCatalogPrograms, uploadWhatIf, type CatalogProgramOption } from '@/features/change-major/components/major-api';
import { CHANGE_OF_MAJOR_POLICY_URL, WHAT_IF_STEPS } from '@/features/change-major/what-if-steps';

interface Props {
  audit: ParsedDegreeAudit | null;
  onCite: (id: string) => void;
  onAuditExpired: () => void;
}

const sh = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} SH`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = (moves: CourseMove[]) => moves.reduce((t, m) => t + m.credits, 0);

export function ChangeMajorTab({ audit, onCite, onAuditExpired }: Props) {
  const [data, setData] = useState<MajorPayload | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const fileInput = useRef<HTMLInputElement | null>(null);

  // The what-if audit belongs to the current audit, so reload whenever that changes.
  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchComparison()
      .then((p) => !cancelled && setData(p))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "The comparison couldn't be loaded."));
    return () => {
      cancelled = true;
    };
  }, [audit]);

  async function run(action: () => Promise<MajorPayload>) {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      setData(next);
      setMessages([]);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      if (!next.hasCurrentAudit && audit) onAuditExpired();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (file) void run(() => uploadWhatIf({ file }));
  };

  const comparison = data?.comparison ?? null;
  const suggestions = useMemo(() => {
    const target = comparison?.whatIf.program ?? 'a different major';
    return [
      `What would switching to ${target} mean for my graduation date?`,
      `Which of my courses still count if I switch to ${target}?`,
      `What should I take next term if I switch to ${target}?`,
      'Who do I talk to about changing my major?',
    ];
  }, [comparison?.whatIf.program]);

  return (
    <div className="space-y-6 p-5 sm:p-6">
      <header>
        <h2 className="font-display text-xl font-semibold text-ink">Change of major</h2>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-muted">
          Compare your current audit with a what-if audit for the program you&apos;re considering: which courses still count, what you&apos;d have left, and whether it takes longer.
        </p>
      </header>

      {!audit ? (
        <p className="rounded-lg border border-line p-4 text-sm text-muted">Add your current degree audit first. The what-if audit is compared with it.</p>
      ) : (
        <>
          {!comparison && <MajorSearch busy={busy} onPick={(p) => void run(() => estimateFromCatalog(p.path))} />}

          {!comparison && (
            <section aria-label="Upload a what-if audit" className="space-y-4 rounded-lg border border-line p-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Exact answer</p>
                <h3 className="mt-1 text-sm font-semibold text-ink">1. Run a what-if audit in myPAWS</h3>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-text">
                  {WHAT_IF_STEPS.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
              <form onSubmit={onSubmit} className="space-y-3">
                <h3 className="text-sm font-semibold text-ink">2. Upload it here</h3>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.html,.htm,.txt"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-sm text-text file:mr-3 file:rounded-md file:border file:border-line file:bg-chip file:px-3 file:py-1.5 file:text-sm file:text-ink"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={!file || busy} className="rounded-md bg-red px-4 py-2 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-50">
                    {busy ? 'Comparing…' : 'Compare programs'}
                  </button>
                  {data?.sampleAvailable && (
                    <button type="button" disabled={busy} onClick={() => void run(() => uploadWhatIf({ sample: true }))} className="rounded-md border border-line px-4 py-2 text-sm text-ink hover:border-red disabled:opacity-50">
                      Try the sample what-if (Economics, BS)
                    </button>
                  )}
                </div>
                <p className="text-xs text-muted">
                  {data?.canSaveToAccount
                    ? 'The what-if audit is saved, encrypted, in your account with your current audit, so it is still here after the app restarts. Remove it any time with "Compare a different program".'
                    : 'Not signed in: the what-if audit stays in memory with your current audit and is cleared when the app restarts. Sign in to keep it in your account.'}
                </p>
              </form>
            </section>
          )}

          {error && (
            <p role="alert" className="text-sm text-red-ink">
              {error}
            </p>
          )}

          {comparison && <ComparisonView c={comparison} fileName={data?.fileName ?? null} saved={Boolean(data?.savedToAccount)} busy={busy} onCite={onCite} onRemove={() => void run(removeWhatIf)} />}

          <section aria-label="Ask the advisor about changing majors" className="flex h-[34rem] flex-col overflow-hidden rounded-lg border border-line">
            <div className="shrink-0 border-b border-line px-4 py-2.5">
              <h3 className="text-sm font-semibold text-ink">Ask about this switch</h3>
              <p className="text-xs text-muted">{comparison ? 'Answers use the comparison above and cite your current audit.' : 'Pick a major or upload a what-if audit for answers about a specific program.'}</p>
            </div>
            <ChatPanel audit={audit} messages={messages} setMessages={setMessages} suggestions={suggestions} onCite={onCite} onAuditExpired={onAuditExpired} inputId="ask-major" />
          </section>
        </>
      )}
    </div>
  );
}

// ---------- type a major ----------

function MajorSearch({ busy, onPick }: { busy: boolean; onPick: (p: CatalogProgramOption) => void }) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<CatalogProgramOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setOptions([]);
      setProblem(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      searchCatalogPrograms(term, ctrl.signal)
        .then((list) => {
          setOptions(list);
          setProblem(list.length ? null : 'No major in the catalog matches that name.');
        })
        .catch((e: unknown) => {
          if (!ctrl.signal.aborted) setProblem(e instanceof Error ? e.message : "The catalog couldn't be searched.");
        })
        .finally(() => !ctrl.signal.aborted && setSearching(false));
    }, 250);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [q]);

  return (
    <section aria-label="Type a major" className="space-y-3 rounded-lg border border-line p-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Quick estimate</p>
        <h3 className="mt-1 text-sm font-semibold text-ink">Type the major you&apos;re considering</h3>
        <p className="mt-1 text-xs text-muted">
          Matches your courses to that major&apos;s requirements in Northeastern&apos;s online catalog. Good for a first look; a what-if audit (below) is exact.
        </p>
      </div>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="For example: Economics, Data Science, Psychology"
        aria-label="Major name"
        className="w-full rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-red focus:outline-none"
      />
      {searching && <p className="text-xs text-muted">Searching the catalog…</p>}
      {problem && !searching && <p className="text-xs text-muted">{problem}</p>}
      {options.length > 0 && (
        <ul className="divide-y divide-line rounded-md border border-line">
          {options.map((p) => (
            <li key={p.path}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onPick(p)}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-ink hover:bg-chip disabled:opacity-50"
              >
                <span>{p.name}</span>
                <span className="shrink-0 text-xs text-muted">{busy ? 'Comparing…' : 'Compare'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- the comparison ----------

function ComparisonView({ c, fileName, saved, busy, onCite, onRemove }: { c: ProgramComparison; fileName: string | null; saved: boolean; busy: boolean; onCite: (id: string) => void; onRemove: () => void }) {
  const lost = c.courses.becomeElectives.filter((m) => m.losesProgramCredit);
  const alreadyElective = [...c.courses.becomeElectives.filter((m) => !m.losesProgramCredit), ...c.courses.notApplied];
  const { impact } = c;
  const headline =
    impact.direction === 'LONGER'
      ? `About ${sh(impact.extraSh)} more (${plural(impact.extraCourses, 'more course')})`
      : impact.direction === 'SHORTER'
        ? `About ${sh(-impact.extraSh)} less to finish`
        : 'No extra semester hours expected';

  return (
    <div className="space-y-6">
      <section aria-label="Programs compared" className="rounded-lg border border-line p-4">
        <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
          <ProgramName label="Now" name={c.current.program} college={c.current.college} />
          <span aria-hidden="true" className="pt-5 text-muted">→</span>
          <ProgramName label="What if" name={c.whatIf.program} college={c.whatIf.college} />
        </div>
        <p className={`mt-4 font-display text-lg font-semibold ${impact.direction === 'LONGER' ? 'text-red-ink' : 'text-ink'}`}>{headline}</p>
        {impact.direction === 'LONGER' && (
          <p className="mt-1 text-sm text-text">
            At 16 SH a term that&apos;s up to {plural(impact.extraSemesters, 'extra semester')}, or less if you add courses to terms you already plan.
          </p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-muted">{impact.explanation}</p>

        <table className="tabular mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="py-1.5 font-medium" scope="col"></th>
              <th className="py-1.5 text-right font-medium" scope="col">Now</th>
              <th className="py-1.5 text-right font-medium" scope="col">If you switch</th>
            </tr>
          </thead>
          <tbody>
            <Row label="Required" a={c.current.credits.required} b={c.whatIf.credits.required} />
            <Row label="Earned" a={c.current.credits.earned} b={c.whatIf.credits.earned} />
            <Row label="In progress" a={c.current.credits.inProgress} b={c.whatIf.credits.inProgress} />
            <Row label="Left on the total" a={c.current.credits.remaining} b={c.whatIf.credits.remaining} />
            <Row label="Open program requirements" a={c.current.openRequirementSh} b={c.whatIf.openRequirementSh} />
            <Row label="Estimated to finish" a={c.current.estimatedShToFinish} b={c.whatIf.estimatedShToFinish} strong />
          </tbody>
        </table>
      </section>

      {c.warnings.length > 0 && (
        <ul className="space-y-1.5 rounded-lg bg-red-wash p-3 text-sm text-text">
          {c.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      <CourseGroup
        title={`Still count (${plural(c.courses.stillCount.length, 'course')}, ${sh(sum(c.courses.stillCount))})`}
        empty="None of your courses fill a requirement in the new program."
        moves={c.courses.stillCount}
        detail={(m) => `Fills ${m.whatIfRoles.map((r) => r.name).join('; ')}`}
      />
      <CourseGroup
        title={`Lose major credit (${plural(lost.length, 'course')}, ${sh(sum(lost))})`}
        note="These still count toward the total semester hours, but only as general electives."
        empty="No course loses its requirement credit."
        moves={lost}
        detail={(m) => `Now counts for ${m.currentRoles.map((r) => r.name).join('; ')}${m.nupath.length ? ` · keeps NUpath ${m.nupath.join(', ')}` : ''}`}
      />
      {alreadyElective.length > 0 && (
        <details className="rounded-lg border border-line px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-ink">Already general electives or NUpath only ({alreadyElective.length})</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {alreadyElective.map((m) => (
              <li key={`${m.course}|${m.term}`}>
                <CourseLabel m={m} />
                {m.nupath.length > 0 && <span className="text-muted"> · NUpath {m.nupath.join(', ')}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}

      <Requirements title={`Still needed for ${c.whatIf.program}`} items={c.newProgramOpen} empty="Nothing open in the program's own requirements." />
      <Requirements title="You'd leave behind" items={c.leftBehind} empty="Nothing: every requirement open today is also in the new program." onCite={onCite} />

      <aside className="rounded-lg border-l-4 border-red bg-chip p-4 text-sm leading-relaxed text-text">
        <p className="font-semibold text-ink">A change of major needs approval</p>
        <p className="mt-1">
          Talk with an advisor in the major you&apos;d move into. They confirm its change-of-major criteria or set up a transition term, and some majors have deadlines, a GPA minimum,
          or an audition. This comparison is an estimate from {c.whatIf.fromCatalog ? 'your audit and the online catalog' : 'your audits'}, not a decision.{' '}
          <a href={CHANGE_OF_MAJOR_POLICY_URL} target="_blank" rel="noreferrer" className="text-red-ink underline">
            Catalog policy
          </a>
        </p>
      </aside>

      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        {c.whatIf.fromCatalog ? (
          <span>
            Estimated from the {c.whatIf.fromCatalog.edition ? `${c.whatIf.fromCatalog.edition} ` : ''}
            <a href={c.whatIf.fromCatalog.url} target="_blank" rel="noreferrer" className="text-red-ink underline">
              catalog page
            </a>
          </span>
        ) : (
          fileName && <span>What-if audit: {fileName}</span>
        )}
        <span>{saved ? 'Saved in your account' : 'Kept until the app restarts'}</span>
        <button type="button" disabled={busy} onClick={onRemove} className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:border-red disabled:opacity-50">
          Compare a different program
        </button>
      </div>
    </div>
  );
}

function ProgramName({ label, name, college }: { label: string; name: string; college: string | null }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-0.5 font-semibold text-ink">{name}</p>
      {college && <p className="text-xs text-muted">{college}</p>}
    </div>
  );
}

function Row({ label, a, b, strong = false }: { label: string; a: number; b: number; strong?: boolean }) {
  const cls = strong ? 'font-semibold text-ink' : 'text-text';
  return (
    <tr className="border-b border-line last:border-0">
      <th scope="row" className={`py-1.5 text-left font-normal ${cls}`}>
        {label}
      </th>
      <td className={`py-1.5 text-right ${cls}`}>{sh(a)}</td>
      <td className={`py-1.5 text-right ${cls} ${a !== b ? 'text-red-ink' : ''}`}>{sh(b)}</td>
    </tr>
  );
}

function CourseLabel({ m }: { m: CourseMove }) {
  return (
    <>
      <span className="font-semibold text-ink">{m.course}</span>
      {m.title && <span className="text-text"> {m.title}</span>}
      <span className="text-muted">
        {' '}
        · {m.term ?? 'term not listed'} · {sh(m.credits)}
        {m.inProgress ? ' · in progress' : ''}
      </span>
    </>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

function CourseGroup({ title, note, empty, moves, detail }: { title: string; note?: string; empty: string; moves: CourseMove[]; detail: (m: CourseMove) => string }) {
  return (
    <Section title={title} note={note}>
      {moves.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {moves.map((m) => (
            <li key={`${m.course}|${m.term}`} className="px-3 py-2 text-sm">
              <CourseLabel m={m} />
              <p className="mt-0.5 text-xs text-muted">{detail(m)}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Requirements({ title, items, empty, onCite }: { title: string; items: OpenRequirement[]; empty: string; onCite?: (id: string) => void }) {
  return (
    <Section title={title}>
      {items.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {items.map((r) => (
            <li key={r.id} className="px-3 py-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold text-ink">{r.name}</span>
                <span className="text-xs text-muted">
                  {r.needs ? `Needs ${r.needs}` : r.inProgress ? 'Finishes with your in-progress courses' : 'Open'}
                  {r.estimatedSh > 0 ? ` · about ${sh(r.estimatedSh)}` : ''}
                </span>
              </div>
              {r.options.length > 0 && (
                <p className="mt-1 text-xs text-text">
                  Options: {r.options.slice(0, 10).join(', ')}
                  {r.options.length > 10 ? ` and ${r.options.length - 10} more` : ''}
                </p>
              )}
              <div className="mt-1 flex flex-wrap gap-2">
                {!onCite && r.alsoOpenNow && <span className="rounded-full bg-chip px-2 py-0.5 text-xs text-muted">Also open on your current audit</span>}
                {onCite && (
                  <button type="button" onClick={() => onCite(r.id)} className="rounded-full border border-line px-2 py-0.5 text-xs text-ink hover:border-red">
                    See {r.id} on your audit
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
