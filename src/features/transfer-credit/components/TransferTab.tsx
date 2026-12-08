'use client';

/**
 * The Transfer credit tab (item 2). Three parts, top to bottom:
 *  1. Quick check: pick the school and course(s); the result card shows the Northeastern equivalent,
 *     the verdict with the rule behind every reason, what it does for the student's audit, and the
 *     source (NEU's Transfer Equivalency Database, with the date it was read).
 *  2. Ask the advisor: the same AI advisor as the main chat, started with transfer questions. It
 *     calls check_transfer_credit / find_transfer_equivalents and cites the database as [src:N].
 *  3. When a person has to decide, a drafted email to the student's academic advisor (scenario,
 *     database entry, questions, and what they asked in the chat). The student edits and sends it.
 * A "find a school" reverse search sits collapsed under the quick check and only searches schools
 * the student names.
 *
 * Wiring (src/shell, Evan): <TransferTab audit={audit} onCite={handleCite} onAuditExpired={handleExpired} />
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ChatPanel, type ChatUiMessage } from '@/features/chat/components/ChatPanel';
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import type { CourseClaim, Situation, Verdict } from '@/features/transfer-credit/rules';
import type { CourseResult } from '@/features/transfer-credit/service';
import type { Institution } from '@/features/transfer-credit/types';
import { checkTransfer, fetchSchool, findEquivalents, saveSchool, searchSchools, type CheckResult, type FindResult, type SchoolDetails } from '@/features/transfer-credit/components/transfer-api';

/** "Effective Fall 2021 to the present", or a plain note when the database prints no dates. */
const effectiveText = (effective: string, capital = false): string => {
  const text = effective === 'no dates listed' ? 'no effective dates listed' : `effective ${effective}`;
  return capital ? text[0].toUpperCase() + text.slice(1) : text;
};

interface Props {
  audit: ParsedDegreeAudit | null;
  onCite: (id: string) => void;
  onAuditExpired: () => void;
}

const SITUATIONS: Array<{ id: Situation; label: string }> = [
  { id: 'PLANNING', label: 'Planning a course elsewhere' },
  { id: 'COMPLETED', label: 'Took a course elsewhere' },
  { id: 'INCOMING', label: 'Credit from before NU' },
  { id: 'EXAM', label: 'AP / IB exam' },
];

const VERDICT_LABEL: Record<Verdict, { label: string; tone: 'good' | 'bad' | 'open' }> = {
  LIKELY_TRANSFERS: { label: 'Likely transfers', tone: 'good' },
  LIKELY_ELECTIVE_ONLY: { label: 'Likely elective credit', tone: 'good' },
  DOES_NOT_TRANSFER: { label: "Doesn't transfer", tone: 'bad' },
  NOT_ELIGIBLE: { label: 'Not eligible', tone: 'bad' },
  NOT_YET_REVIEWED: { label: 'Not reviewed yet', tone: 'open' },
  NEEDS_REVIEW: { label: 'Needs Registrar review', tone: 'open' },
  SCHOOL_NOT_FOUND: { label: 'School not listed', tone: 'open' },
  COULD_NOT_CHECK: { label: "Couldn't check", tone: 'open' },
  NEED_MORE_DETAIL: { label: 'Which course?', tone: 'open' },
};

const GRADES = ['', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F', 'P', 'W'];

const BASE_SUGGESTIONS = [
  'Will a summer class at a community college transfer to Northeastern?',
  'What do my AP scores count for at Northeastern?',
  'Does Baruch have a course that counts as ACCT 1201?',
  'How many transfer credits can I bring in?',
];

interface CourseRowState {
  course: string;
  grade: string;
  term: string;
  credits: string;
  quarter: boolean;
  score: string;
  level: '' | 'HL' | 'SL';
}

const emptyRow = (): CourseRowState => ({ course: '', grade: '', term: '', credits: '', quarter: false, score: '', level: '' });
const stripRuleTags = (s: string) => s.replace(/\s*\[[A-Z]\d+\](?:\s*\[[A-Z]\d+\])*/g, '');
const fmtDate = (d: string | null) => {
  if (!d) return null;
  const date = new Date(`${d}T12:00:00`);
  return Number.isNaN(date.getTime()) ? d : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export function TransferTab({ audit, onCite, onAuditExpired }: Props) {
  const [situation, setSituation] = useState<Situation>('PLANNING');
  const [school, setSchool] = useState<Institution | null>(null);
  const [details, setDetails] = useState<SchoolDetails | null>(null);
  const [rows, setRows] = useState<CourseRowState[]>([emptyRow()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [lastClaims, setLastClaims] = useState<CourseClaim[]>([]);
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const exam = situation === 'EXAM';

  const chatQuestions = useMemo(() => messages.filter((m) => m.role === 'user').map((m) => m.content), [messages]);

  async function pickSchool(i: Institution) {
    setSchool(i);
    setDetails(null);
    setResult(null);
    setError(null);
    try {
      setDetails(await fetchSchool(i.code));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That school's course list couldn't be loaded.");
    }
  }

  async function runCheck(e?: FormEvent) {
    e?.preventDefault();
    if (!school) return setError('Choose a school first.');
    const claims: CourseClaim[] = rows
      .filter((r) => r.course.trim())
      .map((r) => ({
        course: r.course.trim(),
        grade: exam ? null : r.grade || null,
        term: r.term.trim() || null,
        credits: r.credits ? Number(r.credits) : null,
        creditSystem: r.quarter ? 'QUARTER' : 'SEMESTER',
        score: r.score ? Number(r.score) : null,
        level: r.level || null,
      }));
    if (!claims.length) return setError(exam ? 'Name an exam.' : 'Name a course.');
    setBusy(true);
    setError(null);
    try {
      setResult(await checkTransfer({ school: school.name, courses: claims, situation, chatQuestions }));
      setLastClaims(claims);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The check failed.');
    } finally {
      setBusy(false);
    }
  }

  const suggestions = useMemo(() => {
    const first = result?.results[0];
    const claim = lastClaims[0];
    if (!first || !claim || !result?.school) return BASE_SUGGESTIONS;
    const about = exam
      ? `What does ${claim.score ? `a ${claim.score} on ` : ''}${result.school.name.startsWith('Advanced') ? 'AP' : result.school.name.startsWith('International') ? 'IB' : result.school.name} ${claim.course} count for at Northeastern${audit ? ', and what would it fill on my audit' : ''}?`
      : `Will ${lastClaims.map((c) => c.course).join(' and ')} at ${result.school.name} transfer to Northeastern${claim.grade ? ` with a ${claim.grade}` : ''}${claim.term ? ` (${claim.term})` : ''}${audit ? ', and what would it count for on my audit' : ''}?`;
    return [about, ...BASE_SUGGESTIONS.slice(0, 2)];
  }, [result, lastClaims, exam, audit]);

  return (
    <div className="space-y-6 p-5 sm:p-6">
      <header>
        <h2 className="font-display text-xl font-semibold text-ink">Transfer credit</h2>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-muted">
          Checks Northeastern&apos;s Transfer Equivalency Database and the published transfer rules. Only the Registrar decides, so results say &ldquo;likely,&rdquo; never &ldquo;approved.&rdquo;
        </p>
      </header>

      <form onSubmit={runCheck} className="space-y-4 rounded-lg border border-line p-4" aria-label="Check a course">
        <div role="radiogroup" aria-label="Your situation" className="flex flex-wrap gap-1.5">
          {SITUATIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={situation === s.id}
              onClick={() => {
                setSituation(s.id);
                setResult(null);
              }}
              className={`rounded-full border px-3 py-1 text-xs ${situation === s.id ? 'border-ink bg-ink text-panel' : 'border-line text-ink hover:border-ink'}`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <SchoolPicker selected={school} onPick={pickSchool} exam={exam} />
        {school && details && (
          <p className="text-xs text-muted">
            {details.courses.length} courses on file across {details.departments.length} departments
            {details.listedOn ? ` · list read ${fmtDate(details.listedOn)}` : ''}
          </p>
        )}

        {rows.map((r, i) => (
          <CourseRow
            key={i}
            index={i}
            row={r}
            exam={exam}
            school={school}
            courses={details?.courses ?? []}
            onChange={(next) => setRows((prev) => prev.map((x, j) => (j === i ? next : x)))}
            onRemove={rows.length > 1 ? () => setRows((prev) => prev.filter((_, j) => j !== i)) : undefined}
          />
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy || !school} className="rounded-md bg-red px-4 py-2 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-60">
            {busy ? 'Checking the database…' : 'Check transfer credit'}
          </button>
          {rows.length < 3 && !exam && (
            <button type="button" onClick={() => setRows((prev) => [...prev, emptyRow()])} className="text-sm text-ink underline underline-offset-2">
              + Add a course taken with it
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-ink">
            {error}
          </p>
        )}
      </form>

      {result && <CheckResultView result={result} onCite={onCite} onPickSchool={pickSchool} onPickCourse={(code) => setRows((prev) => prev.map((x, j) => (j === 0 ? { ...x, course: code } : x)))} chatQuestions={chatQuestions} />}

      <ReverseSearch audit={audit} />

      <section aria-label="Ask the advisor about transfer credit" className="flex h-[34rem] flex-col overflow-hidden rounded-lg border border-line">
        <div className="shrink-0 border-b border-line px-4 py-2.5">
          <h3 className="text-sm font-semibold text-ink">Ask the advisor</h3>
          <p className="text-xs text-muted">Answers cite the Transfer Equivalency Database and the transfer rules{audit ? ', and check your audit' : ''}.</p>
        </div>
        <ChatPanel audit={audit} messages={messages} setMessages={setMessages} suggestions={suggestions} onCite={onCite} onAuditExpired={onAuditExpired} inputId="ask-transfer" />
      </section>
    </div>
  );
}

// ---------- school picker ----------

function SchoolPicker({ selected, onPick, exam }: { selected: Institution | null; onPick: (i: Institution) => void; exam: boolean }) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Institution[]>([]);
  const [open, setOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || (selected && q === selected.name)) {
      setOptions([]);
      return;
    }
    const t = window.setTimeout(() => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      searchSchools(q, controller.signal)
        .then((r) => setOptions(r.schools))
        .catch(() => undefined);
    }, 200);
    return () => window.clearTimeout(t);
  }, [query, selected]);

  async function quick(name: string) {
    const r = await searchSchools(name).catch(() => ({ schools: [] as Institution[] }));
    const hit = r.schools.find((s) => s.name.toLowerCase().startsWith(name.toLowerCase()));
    if (hit) {
      setQuery(hit.name);
      onPick(hit);
    }
  }

  return (
    <div className="relative">
      <label htmlFor="transfer-school" className="text-sm font-medium text-ink">
        {exam ? 'Exam' : 'School'}
      </label>
      {exam && (
        <div className="mt-1 flex gap-1.5">
          {['Advanced Placement', 'International Baccalaureate'].map((n) => (
            <button key={n} type="button" onClick={() => void quick(n)} className={`rounded-md border px-2.5 py-1 text-xs ${selected?.name.startsWith(n) ? 'border-ink text-ink' : 'border-line text-muted hover:border-ink'}`}>
              {n === 'Advanced Placement' ? 'AP' : 'IB'}
            </button>
          ))}
        </div>
      )}
      <input
        id="transfer-school"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder={exam ? 'Or another exam, e.g. Cambridge Pre-U' : 'e.g. Bunker Hill, Baruch, BMCC'}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-controls="transfer-school-options"
        className="mt-1 w-full rounded-md border border-line bg-panel px-3 py-2 text-sm text-ink placeholder:text-muted/80"
      />
      {open && options.length > 0 && (
        <ul id="transfer-school-options" role="listbox" className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-line bg-panel shadow-lg">
          {options.map((o) => (
            <li key={o.code} role="option" aria-selected={selected?.code === o.code}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery(o.name);
                  setOpen(false);
                  onPick(o);
                }}
                className="w-full px-3 py-2 text-left text-sm text-ink hover:bg-chip"
              >
                {o.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- one course row ----------

function CourseRow({
  index,
  row,
  exam,
  school,
  courses,
  onChange,
  onRemove,
}: {
  index: number;
  row: CourseRowState;
  exam: boolean;
  school: Institution | null;
  courses: Array<{ code: string; title: string | null }>;
  onChange: (r: CourseRowState) => void;
  onRemove?: () => void;
}) {
  const id = `transfer-course-${index}`;
  const ib = school?.name.startsWith('International Baccalaureate');
  const set = (patch: Partial<CourseRowState>) => onChange({ ...row, ...patch });
  return (
    <fieldset className="grid grid-cols-2 gap-2 sm:grid-cols-6">
      <legend className="sr-only">{exam ? 'Exam' : `Course ${index + 1}`}</legend>
      <div className="col-span-2 sm:col-span-3">
        <label htmlFor={id} className="text-xs text-muted">
          {exam ? 'Exam' : index === 0 ? 'Course' : 'Taken with'}
        </label>
        <input id={id} list={`${id}-list`} value={row.course} onChange={(e) => set({ course: e.target.value })} placeholder={exam ? 'e.g. Calculus AB' : 'e.g. ECO 201'} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
        <datalist id={`${id}-list`}>
          {courses.slice(0, 600).map((c) => (
            <option key={c.code} value={c.code}>
              {c.title ?? ''}
            </option>
          ))}
        </datalist>
      </div>
      {exam ? (
        <>
          <label className="text-xs text-muted">
            Score
            <input inputMode="numeric" value={row.score} onChange={(e) => set({ score: e.target.value.replace(/[^0-9]/g, '').slice(0, 1) })} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
          </label>
          {ib && (
            <label className="text-xs text-muted">
              Level
              <select value={row.level} onChange={(e) => set({ level: e.target.value as CourseRowState['level'] })} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-ink">
                <option value="">—</option>
                <option value="HL">HL</option>
                <option value="SL">SL</option>
              </select>
            </label>
          )}
        </>
      ) : (
        <>
          <label className="text-xs text-muted">
            Grade
            <select value={row.grade} onChange={(e) => set({ grade: e.target.value })} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-ink">
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {g || 'Not yet'}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Term
            <input value={row.term} onChange={(e) => set({ term: e.target.value })} placeholder="Summer 1 2027" className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
          </label>
          <label className="text-xs text-muted">
            Credits
            <input inputMode="decimal" value={row.credits} onChange={(e) => set({ credits: e.target.value.replace(/[^0-9.]/g, '').slice(0, 4) })} placeholder="3" className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
          </label>
          <label className="col-span-2 flex items-center gap-1.5 text-xs text-muted sm:col-span-6">
            <input type="checkbox" checked={row.quarter} onChange={(e) => set({ quarter: e.target.checked })} />
            Quarter credits
            {onRemove && (
              <button type="button" onClick={onRemove} className="ml-auto text-xs text-muted underline underline-offset-2">
                Remove
              </button>
            )}
          </label>
        </>
      )}
    </fieldset>
  );
}

// ---------- the result ----------

function CheckResultView({
  result,
  onCite,
  onPickSchool,
  onPickCourse,
  chatQuestions,
}: {
  result: CheckResult;
  onCite: (id: string) => void;
  onPickSchool: (i: Institution) => void;
  onPickCourse: (code: string) => void;
  chatQuestions: string[];
}) {
  const [showEmail, setShowEmail] = useState(false);
  if (result.school_candidates.length) {
    return (
      <section className="rounded-lg border border-line p-4" aria-label="Which school?">
        <p className="text-sm font-medium text-ink">Several schools match. Which one?</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {result.school_candidates.map((s) => (
            <button key={s.code} type="button" onClick={() => onPickSchool(s)} className="rounded-full border border-line px-3 py-1 text-xs text-ink hover:border-ink">
              {s.name}
            </button>
          ))}
        </div>
      </section>
    );
  }
  const checked = fmtDate(result.source.checked_on);
  return (
    <section aria-label="Transfer credit result" className="space-y-3">
      {result.results.map((r, i) => (
        <ResultCard key={`${r.course}-${i}`} r={r} onCite={onCite} onPickCourse={onPickCourse} />
      ))}
      <p className="text-xs text-muted">
        Source:{' '}
        <a href={result.source.url} target="_blank" rel="noreferrer noopener" className="text-red-ink underline underline-offset-2">
          {result.source.title}
        </a>
        {checked ? ` · checked ${checked}${result.source.live ? ' (live)' : ' (saved copy)'}` : ''}
        {result.source.stale ? ' · this saved copy is old and the site could not be reached to refresh it' : ''}
        {result.problem ? ` · ${result.problem.message}` : ''}
      </p>
      {result.rules.length > 0 && (
        <details className="rounded-md border border-line px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-ink">Rules behind this answer ({result.rules.length})</summary>
          <ul className="mt-2 space-y-1.5 text-xs text-text">
            {result.rules.map((rule) => (
              <li key={rule.id}>
                <span className="font-semibold text-ink">{rule.id}.</span> {rule.text}{' '}
                <a href={rule.source_url} target="_blank" rel="noreferrer noopener" className="text-muted underline underline-offset-2">
                  {rule.source_title}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
      {result.advisor_handoff && (
        <aside className="rounded-lg border border-red/35 bg-red-wash px-4 py-3" aria-label="Your advisor needs to weigh in">
          <p className="text-sm font-semibold text-red-ink">Your academic advisor needs to weigh in on this</p>
          <p className="mt-1 text-sm text-text">The database can&apos;t settle it. I drafted an email with the details and the questions to ask; review it and send it yourself.</p>
          {!showEmail ? (
            <button type="button" onClick={() => setShowEmail(true)} className="mt-2 rounded-md border border-ink px-3 py-1.5 text-sm font-medium text-ink">
              Draft the email
            </button>
          ) : (
            <HandoffEditor subject={result.advisor_handoff.subject} body={result.advisor_handoff.body} chatQuestions={chatQuestions} />
          )}
        </aside>
      )}
    </section>
  );
}

function ResultCard({ r, onCite, onPickCourse }: { r: CourseResult; onCite: (id: string) => void; onPickCourse: (code: string) => void }) {
  const v = VERDICT_LABEL[r.verdict];
  const tone = v.tone === 'good' ? 'border-ink text-ink' : v.tone === 'bad' ? 'border-red text-red-ink' : 'border-line text-muted';
  return (
    <article className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">
          {r.listed_as ?? r.course}
          {r.title ? <span className="font-normal text-muted"> · {r.title}</span> : null}
        </h3>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone}`}>
          {v.label}
          {r.verdict.startsWith('LIKELY') ? ` · ${r.confidence.toLowerCase()} confidence` : ''}
        </span>
      </div>
      {r.equivalent && (
        <p className="mt-2 text-sm text-text">
          <span className="text-muted">Counts as </span>
          {r.equivalent.neu.map((n, i) => (
            <span key={`${n.course}-${i}`}>
              {i > 0 && <span className="text-muted"> and </span>}
              <span className="font-semibold text-ink">{n.course}</span>
              {n.title ? ` ${n.title}` : ''}
            </span>
          ))}
          {r.equivalent.nupath.length > 0 && (
            <span className="ml-1.5 inline-flex gap-1">
              {r.equivalent.nupath.map((a) => (
                <span key={a} className="rounded border border-line px-1.5 text-xs text-ink" title="NUpath attribute">
                  {a}
                </span>
              ))}
            </span>
          )}
          <span className="block text-xs text-muted">{effectiveText(r.equivalent.effective, true)}</span>
        </p>
      )}
      {r.course_candidates && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.course_candidates.map((c) => (
            <button key={c.code} type="button" onClick={() => onPickCourse(c.code)} className="rounded-full border border-line px-3 py-1 text-xs text-ink hover:border-ink">
              {c.code}
              {c.title ? ` · ${c.title}` : ''}
            </button>
          ))}
        </div>
      )}
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text">
        {r.reasons.map((reason, i) => (
          <li key={i}>{stripRuleTags(reason)}</li>
        ))}
        {r.alternatives.map((a, i) => (
          <li key={`alt-${i}`} className="text-muted">
            {stripRuleTags(a.note)}
          </li>
        ))}
        {r.credits.note && <li>{stripRuleTags(r.credits.note)}</li>}
      </ul>
      {r.impact && (
        <div className="mt-3 rounded-md bg-chip px-3 py-2 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">On your audit</p>
          {r.impact.could_fill.length > 0 && (
            <p className="mt-1 text-text">
              Could fill:{' '}
              {r.impact.could_fill.map((f, i) => (
                <span key={f.id}>
                  {i > 0 && ', '}
                  {f.item}{' '}
                  <button type="button" className="cite-chip" onClick={() => onCite(f.id)}>
                    §{f.id}
                  </button>
                </span>
              ))}
            </p>
          )}
          {r.impact.nupath.fills_open.length > 0 && <p className="mt-1 text-text">Open NUpath it carries: {r.impact.nupath.fills_open.join(', ')}</p>}
          {r.impact.notes.map((n, i) => (
            <p key={i} className="mt-1 text-text">
              {stripRuleTags(n)}
            </p>
          ))}
          {!r.impact.could_fill.length && !r.impact.nupath.fills_open.length && !r.impact.notes.length && <p className="mt-1 text-muted">No open requirement on your audit matches it.</p>}
        </div>
      )}
    </article>
  );
}

// ---------- email to the advisor ----------

function HandoffEditor({ subject: initialSubject, body: initialBody, chatQuestions }: { subject: string; body: string; chatQuestions: string[] }) {
  const withChat = useMemo(() => {
    const asked = chatQuestions.slice(-4).filter((q) => !initialBody.includes(q.slice(0, 40)));
    if (!asked.length) return initialBody;
    const block = ['What I asked while checking:', ...asked.map((q) => `- "${q.length > 220 ? `${q.slice(0, 217)}...` : q}"`), ''].join('\n');
    return initialBody.replace(/\nI checked this with Ask an Advisor/, `\n${block}\nI checked this with Ask an Advisor`);
  }, [initialBody, chatQuestions]);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(withChat);
  const [copied, setCopied] = useState(false);
  const mailto = `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <div className="mt-3 space-y-2">
      <label className="block text-xs text-muted">
        To (your academic advisor)
        <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="advisor@northeastern.edu" className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
      </label>
      <label className="block text-xs text-muted">
        Subject
        <input value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
      </label>
      <label className="block text-xs text-muted">
        Message
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={14} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 font-mono text-xs text-ink" />
      </label>
      <div className="flex flex-wrap gap-2">
        <a href={mailto} className="rounded-md bg-red px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-ink">
          Open in my email app
        </a>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(`Subject: ${subject}\n\n${body}`).then(() => setCopied(true));
          }}
          className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:border-ink"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="text-xs text-muted">Nothing is sent for you. Add your name before sending.</p>
    </div>
  );
}

// ---------- reverse search ----------

const GROUP_OPTIONS = [
  { id: '', label: 'Schools I name' },
  { id: 'cuny', label: 'CUNY colleges (New York City)' },
  { id: 'boston-community-colleges', label: 'Boston-area community colleges' },
  { id: 'massachusetts-state-universities', label: 'Massachusetts state universities' },
];

function ReverseSearch({ audit }: { audit: ParsedDegreeAudit | null }) {
  const [kind, setKind] = useState<'course' | 'nupath' | 'requirement'>('course');
  const [target, setTarget] = useState('');
  const [group, setGroup] = useState('');
  const [schools, setSchools] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<FindResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);

  async function run(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const names = schools.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
      setFound(
        await findEquivalents({
          schools: group ? [] : names,
          group: group || null,
          neuCourse: kind === 'course' ? target : null,
          nupath: kind === 'nupath' ? target : null,
          requirementId: kind === 'requirement' ? target : null,
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The search failed.');
    } finally {
      setBusy(false);
    }
  }

  async function saveWhole(code: string, name: string) {
    setSaving(code);
    setSaveNote(`Saving every department of ${name}; this can take a minute…`);
    try {
      const r = await saveSchool(code);
      setSaveNote(r.problem ? `Stopped: ${r.problem} (${r.read} read, ${r.remaining} left; try again later).` : `Saved ${name}: ${r.departments} departments. Search again for complete results.`);
    } catch (err) {
      setSaveNote(err instanceof Error ? err.message : 'Saving failed.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <details className="rounded-lg border border-line px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium text-ink">Looking for a school that offers an equivalent?</summary>
      <form onSubmit={run} className="mt-3 space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <label className="text-xs text-muted">
            Find
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-ink">
              <option value="course">NU course</option>
              <option value="nupath">NUpath</option>
              {audit && <option value="requirement">Requirement</option>}
            </select>
          </label>
          <label className="col-span-2 text-xs text-muted">
            {kind === 'course' ? 'Northeastern course' : kind === 'nupath' ? 'NUpath code' : 'Requirement ID from your audit'}
            <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={kind === 'course' ? 'ACCT 1201' : kind === 'nupath' ? 'DD' : 'R09.3'} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
          </label>
        </div>
        <label className="block text-xs text-muted">
          Where
          <select value={group} onChange={(e) => setGroup(e.target.value)} className="mt-0.5 w-full rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-ink">
            {GROUP_OPTIONS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        {!group && (
          <label className="block text-xs text-muted">
            Up to 5 schools, separated by commas
            <input value={schools} onChange={(e) => setSchools(e.target.value)} placeholder="Baruch, BMCC, Hunter College" className="mt-0.5 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink" />
          </label>
        )}
        <button type="submit" disabled={busy || !target.trim() || (!group && !schools.trim())} className="rounded-md border border-ink px-3 py-1.5 text-sm font-medium text-ink disabled:opacity-50">
          {busy ? 'Searching…' : 'Search these schools'}
        </button>
        {error && <p className="text-sm text-red-ink">{error}</p>}
      </form>
      {found && (
        <div className="mt-3 space-y-2 text-sm">
          {!found.ok && <p className="text-text">{found.error && found.error !== 'No schools named.' ? found.error : found.note}</p>}
          {found.matches.map((m, i) => (
            <div key={i} className="rounded-md border border-line px-3 py-2">
              <p className="text-ink">
                <span className="font-semibold">{m.school}</span>: {m.transfer_side} → {m.neu.map((n) => n.course).join(' and ')}
              </p>
              <p className="text-xs text-muted">
                {m.match === 'DIRECT' ? 'Direct equivalent' : m.match === 'ELECTIVE' ? 'Elective credit' : 'Carries the NUpath attribute'} · {effectiveText(m.effective)}
                {m.nupath.length ? ` · NUpath ${m.nupath.join(', ')}` : ''}
              </p>
            </div>
          ))}
          {found.ok && <p className="text-xs text-muted">{found.note}</p>}
          {found.unresolved.map((u) => (
            <p key={u.asked} className="text-xs text-muted">
              &ldquo;{u.asked}&rdquo;: {u.candidates.length ? `did you mean ${u.candidates.slice(0, 3).join(', ')}?` : 'not in the database.'}
            </p>
          ))}
          {found.searched
            .filter((s) => !s.complete)
            .map((s) => (
              <button key={s.code} type="button" disabled={saving !== null} onClick={() => void saveWhole(s.code, s.school)} className="mr-2 text-xs text-ink underline underline-offset-2 disabled:opacity-50">
                Save all of {s.school} for a complete search
              </button>
            ))}
          {saveNote && <p className="text-xs text-muted">{saveNote}</p>}
        </div>
      )}
    </details>
  );
}
