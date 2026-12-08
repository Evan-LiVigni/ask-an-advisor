'use client';
/**
 * The Class openings tab: live seats from Northeastern's class search, and schedules built from the
 * courses the degree audit still needs. A picked schedule goes into the Husky Plan, which the
 * Degree audit tab draws.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { normalizeCourseCode } from '@/shared/academic/courses';
import { formatSh, plural, prettyTitle } from '@/shared/format';
import { DAY_SHORT, formatClock, formatMeetings } from '@/shared/schedule/time';
import { withPlannedTerm } from '@/shared/schedule/husky-plan';
import { toneClass, WeekGrid } from '@/shared/components/WeekGrid';
import type { NUpathCode, ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { PlannedTerm } from '@/shared/types/plan';
import type { CandidateView, ScheduleOptionView, ScheduleResponse } from '@/features/class-openings/api';
import { fetchClassTerms, fetchSections, requestSchedules } from '@/features/class-openings/client';
import type { ClassTerm, LiveLookup, LiveSection } from '@/features/class-openings/types';

interface Props {
  audit: ParsedDegreeAudit | null;
  context: StudentContext | null;
  onSaveContext: (context: StudentContext) => Promise<void>;
  /** Switch to the Degree audit tab's Husky Plan. */
  onShowPlan: () => void;
}

const sectionHeading = 'font-display text-lg font-semibold text-ink';
const field = 'mt-1 w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm text-ink';
const CREDIT_CHOICES = [4, 8, 12, 16, 18, 20];
const START_CHOICES: Array<[number | null, string]> = [[null, 'Any time'], [480, '8 am'], [540, '9 am'], [600, '10 am'], [660, '11 am'], [720, '12 pm']];
const END_CHOICES: Array<[number | null, string]> = [[null, 'Any time'], [900, '3 pm'], [960, '4 pm'], [1020, '5 pm'], [1080, '6 pm'], [1200, '8 pm']];
const NUPATH = new Set(['ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER', 'WF', 'WD', 'WI', 'EX', 'CE']);

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

function SeatBadge({ s }: { s: LiveSection }) {
  if (s.status === 'OPEN') {
    const low = s.seatsOpen <= 3;
    return (
      <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-medium tabular ${low ? 'border-red/50 text-red-ink' : 'border-line text-ink'}`}>
        {plural(s.seatsOpen, 'seat')} open
      </span>
    );
  }
  if (s.status === 'WAITLIST') return <span className="inline-block rounded bg-red-wash px-1.5 py-0.5 text-[11px] font-medium text-red-ink tabular">Full · waitlist {s.waitOpen} left</span>;
  return <span className="inline-block rounded bg-chip px-1.5 py-0.5 text-[11px] font-medium text-muted">Full</span>;
}

const OUTCOME_TEXT: Record<CandidateView['outcome'], string> = {
  SCHEDULED: 'In the options',
  NOT_CHOSEN: 'Fits, not picked',
  NO_FIT: "Doesn't fit your times",
  FULL: 'Full',
  OTHER_CAMPUS: 'Other campus',
  NOT_OFFERED: 'Not offered',
  NOT_NEEDED: 'Not needed',
  NOT_ELIGIBLE: "Can't register yet",
};

export function ClassOpeningsTab({ audit, context, onSaveContext, onShowPlan }: Props) {
  const [terms, setTerms] = useState<ClassTerm[]>([]);
  const [term, setTerm] = useState('');
  const [campuses, setCampuses] = useState<string[]>(['Boston']);
  const [termsError, setTermsError] = useState<string | null>(null);

  const [credits, setCredits] = useState(16);
  const [earliest, setEarliest] = useState<number | null>(null);
  const [latest, setLatest] = useState<number | null>(null);
  const [daysOff, setDaysOff] = useState<number[]>([]);
  const [campus, setCampus] = useState('Boston');
  const [online, setOnline] = useState(false);
  const [waitlist, setWaitlist] = useState(false);
  const [include, setInclude] = useState<string[]>([]);
  const [exclude, setExclude] = useState<string[]>([]);
  const [addText, setAddText] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [result, setResult] = useState<ScheduleResponse | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchClassTerms(controller.signal)
      .then((p) => {
        setTerms(p.terms);
        setTerm(p.defaultTerm ?? p.terms[0]?.code ?? '');
        if (p.campuses.length) setCampuses(p.campuses);
      })
      .catch((e) => !controller.signal.aborted && setTermsError(errorText(e, "Northeastern's class search couldn't be reached.")));
    return () => controller.abort();
  }, []);

  const termLabel = terms.find((t) => t.code === term)?.label ?? '';
  const planned = context?.huskyPlan?.find((t) => t.term === (result?.termLabel ?? termLabel)) ?? null;
  const selected = result?.options.find((o) => o.id === selectedId) ?? result?.options[0] ?? null;

  // One color per course across every option, so the same course looks the same everywhere.
  const tones = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of result?.options ?? []) for (const c of o.courses) if (!map.has(c.course)) map.set(c.course, map.size);
    return map;
  }, [result]);

  async function build(fresh = false, nextExclude = exclude) {
    if (!term) return;
    setBuilding(true);
    setBuildError(null);
    try {
      const r = await requestSchedules({
        term,
        prefs: { targetCredits: credits, earliestStart: earliest, latestEnd: latest, daysOff, allowWaitlist: waitlist, campus, includeOnline: online },
        include,
        exclude: nextExclude,
        fresh,
      });
      setResult(r);
      setSelectedId(r.options[0]?.id ?? null);
      setSaveState('idle');
    } catch (e) {
      setBuildError(errorText(e, "Schedules couldn't be built right now."));
    } finally {
      setBuilding(false);
    }
  }

  function addCourse(e: FormEvent) {
    e.preventDefault();
    const codes = addText.split(/[,;]+/).map((c) => normalizeCourseCode(c)).filter((c): c is string => c !== null);
    if (!codes.length) {
      setAddError('Type a course code such as FINA 4370.');
      return;
    }
    setInclude((prev) => [...new Set([...prev, ...codes])].slice(0, 8));
    setExclude((prev) => prev.filter((c) => !codes.includes(c)));
    setAddText('');
    setAddError(null);
  }

  function toggleExclude(course: string) {
    const next = exclude.includes(course) ? exclude.filter((c) => c !== course) : [...exclude, course];
    setExclude(next);
    void build(false, next);
  }

  async function addToPlan(option: ScheduleOptionView) {
    if (!context || !result) return;
    setSaveState('saving');
    const entry: PlannedTerm = {
      term: result.termLabel,
      termCode: result.term,
      optionLabel: option.label,
      chosenAt: new Date().toISOString(),
      sections: option.courses.map((c) => ({
        course: c.course,
        title: c.title,
        crn: c.section.crn,
        credits: c.credits,
        meetings: c.section.meetings,
        instructor: c.section.instructor,
        campus: c.section.campus,
        seatsWhenChosen: c.section.seatsOpen,
        waitlisted: c.section.status !== 'OPEN',
        countsToward: c.fills,
        nupath: c.nupath.filter((n): n is NUpathCode => NUPATH.has(n)),
        ...(c.checkPrerequisites ? { checkPrerequisites: true } : {}),
      })),
    };
    try {
      await onSaveContext({ ...context, huskyPlan: withPlannedTerm(context.huskyPlan, entry) });
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  }

  async function copyCrns(option: ScheduleOptionView) {
    try {
      await navigator.clipboard.writeText(option.courses.map((c) => c.section.crn).join(', '));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const program = audit ? prettyTitle(audit.header.degree ?? audit.header.majors[0] ?? 'your program') : null;

  return (
    <div className="pb-12">
      <div className="px-6 pb-4 pt-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold leading-tight text-ink">Class openings</h1>
            <p className="mt-1 text-sm text-muted">Live seats from Northeastern&apos;s class search, and schedules built from what your degree still needs.</p>
          </div>
          <label className="text-sm text-ink">
            Term
            <select
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setResult(null);
              }}
              className={`${field} w-40`}
              disabled={!terms.length}
            >
              {terms.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.label}
                  {t.viewOnly ? ' (past)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {termsError && <p className="mt-3 rounded-md border border-red/40 bg-red-wash px-3 py-2 text-sm text-ink">{termsError}</p>}
      </div>

      {/* ---------------------------------------------------------------- build a schedule */}
      <section aria-labelledby="build-heading" className="border-t border-line px-6 py-5">
        <h2 id="build-heading" className={sectionHeading}>
          Build my schedule
        </h2>
        <p className="mt-1 text-sm text-muted">
          {audit
            ? `Courses come from the open requirements on your ${program} audit, checked against live seats.`
            : 'Add your degree audit so schedules use courses from your major. You can still add courses by hand below.'}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="text-sm text-ink">
            Load
            <select value={credits} onChange={(e) => setCredits(Number(e.target.value))} className={field}>
              {CREDIT_CHOICES.map((c) => (
                <option key={c} value={c}>
                  {c} SH{c % 4 === 0 ? ` (${c / 4} course${c === 4 ? '' : 's'})` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-ink">
            Start after
            <select value={earliest ?? ''} onChange={(e) => setEarliest(e.target.value ? Number(e.target.value) : null)} className={field}>
              {START_CHOICES.map(([v, l]) => (
                <option key={l} value={v ?? ''}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-ink">
            Done by
            <select value={latest ?? ''} onChange={(e) => setLatest(e.target.value ? Number(e.target.value) : null)} className={field}>
              {END_CHOICES.map(([v, l]) => (
                <option key={l} value={v ?? ''}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-ink">
            Campus
            <select value={campus} onChange={(e) => setCampus(e.target.value)} className={field}>
              {campuses.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        <fieldset className="mt-3">
          <legend className="text-sm text-ink">Days off</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5].map((d) => {
              const on = daysOff.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setDaysOff((prev) => (on ? prev.filter((x) => x !== d) : [...prev, d].slice(0, 4)))}
                  className={`rounded-md border px-2.5 py-1 text-sm ${on ? 'border-red bg-red-wash font-medium text-red-ink' : 'border-line text-ink hover:border-red'}`}
                >
                  {DAY_SHORT[d]}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-ink">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} className="h-4 w-4 accent-[var(--red)]" />
            Online sections too
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={waitlist} onChange={(e) => setWaitlist(e.target.checked)} className="h-4 w-4 accent-[var(--red)]" />
            Allow waitlisted sections
          </label>
        </div>

        <form onSubmit={addCourse} className="mt-4">
          <label className="text-sm text-ink" htmlFor="add-course">
            Must include (optional)
          </label>
          <div className="mt-1 flex gap-2">
            <input id="add-course" value={addText} onChange={(e) => setAddText(e.target.value)} placeholder="FINA 4370" className={`${field} mt-0 flex-1`} />
            <button type="submit" className="rounded-md border border-ink px-3 py-1.5 text-sm font-medium text-ink">
              Add
            </button>
          </div>
          {addError && <p className="mt-1 text-xs text-red-ink">{addError}</p>}
          {include.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {include.map((c) => (
                <span key={c} className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs text-ink">
                  {c}
                  <button type="button" aria-label={`Remove ${c}`} onClick={() => setInclude((prev) => prev.filter((x) => x !== c))} className="text-muted hover:text-red-ink">
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </form>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => build(false)}
            disabled={building || !term || (!audit && !include.length)}
            className="rounded-md bg-red px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-60"
          >
            {building ? 'Checking live seats…' : result ? 'Rebuild schedules' : 'Build schedules'}
          </button>
          {building && <span className="text-xs text-muted">Northeastern&apos;s class search can take 10 to 20 seconds.</span>}
        </div>
        {buildError && <p className="mt-3 rounded-md border border-red/40 bg-red-wash px-3 py-2 text-sm text-ink">{buildError}</p>}
      </section>

      {result && <Results
        result={result}
        selected={selected}
        onSelect={setSelectedId}
        tones={tones}
        planned={planned}
        canSave={Boolean(context && audit)}
        saveState={saveState}
        onSave={addToPlan}
        onShowPlan={onShowPlan}
        copied={copied}
        onCopy={copyCrns}
        onRefresh={() => build(true)}
        refreshing={building}
        exclude={exclude}
        onToggleExclude={toggleExclude}
      />}

      <SeatLookup term={term} termLabel={termLabel} suggestions={(result?.candidates ?? []).slice(0, 6).map((c) => c.course)} />
    </div>
  );
}

/* ---------------------------------------------------------------- results */

function Results(props: {
  result: ScheduleResponse;
  selected: ScheduleOptionView | null;
  onSelect: (id: string) => void;
  tones: Map<string, number>;
  planned: PlannedTerm | null;
  canSave: boolean;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  onSave: (o: ScheduleOptionView) => void;
  onShowPlan: () => void;
  copied: boolean;
  onCopy: (o: ScheduleOptionView) => void;
  onRefresh: () => void;
  refreshing: boolean;
  exclude: string[];
  onToggleExclude: (course: string) => void;
}) {
  const { result, selected, tones } = props;
  const source = result.source === 'SEARCHNEU' ? 'SearchNEU (may be up to a day old)' : "Northeastern's class search";
  return (
    <section aria-labelledby="options-heading" className="border-t border-line px-6 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="options-heading" className={sectionHeading}>
          {result.options.length ? `${plural(result.options.length, 'option')} for ${result.termLabel}` : `No schedule found for ${result.termLabel}`}
        </h2>
        {result.checkedAt && (
          <p className="text-xs text-muted">
            Seats checked {clock(result.checkedAt)} · {source}{' '}
            <button type="button" onClick={props.onRefresh} disabled={props.refreshing} className="ml-1 underline underline-offset-2 hover:text-red-ink disabled:opacity-60">
              Refresh
            </button>
          </p>
        )}
      </div>
      {[result.problem, ...result.warnings].filter(Boolean).map((w) => (
        <p key={w} className="mt-2 rounded-md border border-red/40 bg-red-wash px-3 py-2 text-sm text-ink">
          {w}
        </p>
      ))}
      {result.notes.map((n) => (
        <p key={n} className="mt-2 text-sm text-muted">
          {n}
        </p>
      ))}
      {!result.options.length && result.candidates.length > 0 && (
        <p className="mt-2 text-sm text-text">Nothing fits all of your filters. Try fewer days off, a wider time range, or allowing waitlisted sections; the list below says why each course was left out.</p>
      )}

      {result.options.length > 0 && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Schedule options">
          {result.options.map((o, i) => {
            const on = selected?.id === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => props.onSelect(o.id)}
                className={`rounded-lg border p-3 text-left ${on ? 'border-red bg-red-wash/40 shadow-[inset_3px_0_0_var(--red)]' : 'border-line hover:border-red'}`}
              >
                <span className="block text-[11px] uppercase tracking-wide text-muted">Option {i + 1}</span>
                <span className="block font-semibold text-ink">{o.label}</span>
                <span className="mt-0.5 block text-xs leading-snug text-text">{o.reason}</span>
                <span className="mt-2 flex items-center gap-1">
                  {o.courses.map((c) => (
                    <span key={c.course} title={c.course} className={`tone-dot ${toneClass(tones.get(c.course) ?? 0)} inline-block h-2 w-4 rounded-sm`} />
                  ))}
                </span>
                <span className="mt-1.5 block text-xs text-muted tabular">
                  {formatSh(o.credits)} SH · {plural(o.stats.days.length, 'day')}
                  {o.stats.earliest !== null ? ` · from ${formatClock(o.stats.earliest)}` : ''}
                  {o.stats.waitlisted ? ` · ${o.stats.waitlisted} waitlisted` : ''}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="mt-5">
          <WeekGrid
            blocks={selected.courses.map((c) => ({ key: c.section.crn, label: c.course, tone: tones.get(c.course) ?? 0, meetings: c.section.meetings, dashed: c.section.status !== 'OPEN', detail: c.title ?? undefined }))}
            caption={`Weekly schedule for ${selected.label}`}
          />
          <ul className="mt-4">
            {selected.courses.map((c) => (
              <li key={c.section.crn} className="flex gap-3 border-t border-line py-2.5">
                <span aria-hidden className={`tone-dot ${toneClass(tones.get(c.course) ?? 0)} mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">
                    <span className="font-semibold">{c.course}</span> {c.title}
                    <span className="text-muted"> · {formatSh(c.credits)} SH</span>
                  </p>
                  <p className="text-xs text-muted">
                    {formatMeetings(c.section.meetings)}
                    {c.section.meetings[0]?.where ? ` · ${c.section.meetings[0].where}` : ''}
                    {c.section.instructor ? ` · ${c.section.instructor}` : ''}
                    {c.section.campus && c.section.campus !== 'Boston' ? ` · ${c.section.campus}` : ''}
                  </p>
                  {c.fills.length > 0 && <p className="mt-0.5 text-xs text-text">Counts toward {c.fills.map((f) => f.requirement).join(', ')}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <SeatBadge s={c.section} />
                  <p className="mt-1 text-[11px] text-muted tabular">CRN {c.section.crn}</p>
                </div>
              </li>
            ))}
          </ul>
          {selected.warnings.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-red-ink">
              {selected.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {props.saveState === 'saved' ? (
              <>
                <span className="text-sm font-medium text-ink">Added to your Husky Plan for {result.termLabel}.</span>
                <button type="button" onClick={props.onShowPlan} className="rounded-md border border-ink px-3 py-1.5 text-sm font-medium text-ink">
                  See it in Degree audit
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => props.onSave(selected)}
                disabled={!props.canSave || props.saveState === 'saving'}
                className="rounded-md bg-red px-4 py-2 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-60"
              >
                {props.saveState === 'saving' ? 'Adding…' : 'Add to my Husky Plan'}
              </button>
            )}
            <button type="button" onClick={() => props.onCopy(selected)} className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:border-red">
              {props.copied ? 'Copied' : 'Copy CRNs'}
            </button>
            {props.saveState === 'error' && <span className="text-xs text-red-ink">Couldn&apos;t save. Try again.</span>}
          </div>
          <p className="mt-2 text-xs text-muted">
            {!props.canSave
              ? 'Add your degree audit to keep schedules in a Husky Plan.'
              : props.planned && props.saveState !== 'saved'
                ? `Your Husky Plan already has a ${props.planned.term} schedule (${props.planned.optionLabel}); adding this one replaces it.`
                : 'A plan does not hold seats. Register in Student Hub when your time ticket opens.'}
          </p>
        </div>
      )}

      {result.candidates.length > 0 && (
        <details className="mt-5 rounded-md border border-line px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-ink">
            Courses considered ({result.candidates.length}){props.exclude.length ? `, ${props.exclude.length} removed` : ''}
          </summary>
          <ul className="mt-2">
            {result.candidates.map((c) => (
              <li key={c.course} className="flex items-start gap-3 border-t border-line py-2 first:border-t-0">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">
                    <span className="font-semibold">{c.course}</span> {c.title}
                  </p>
                  <p className="text-xs text-muted">{c.why}</p>
                  <p className="text-xs text-muted">
                    <span className={c.outcome === 'SCHEDULED' ? 'font-medium text-ink' : c.outcome === 'FULL' || c.outcome === 'NO_FIT' || c.outcome === 'NOT_ELIGIBLE' ? 'text-red-ink' : ''}>{OUTCOME_TEXT[c.outcome]}</span>
                    {c.outcome !== 'SCHEDULED' ? ` · ${c.detail}` : ''}
                  </p>
                </div>
                {c.source !== 'ADDED' && (
                  <button type="button" onClick={() => props.onToggleExclude(c.course)} className="shrink-0 text-xs text-muted underline underline-offset-2 hover:text-red-ink">
                    Skip
                  </button>
                )}
              </li>
            ))}
          </ul>
          {props.exclude.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line pt-2 text-xs text-muted">
              Skipped:
              {props.exclude.map((c) => (
                <button key={c} type="button" onClick={() => props.onToggleExclude(c)} className="rounded-full border border-line px-2 py-0.5 text-ink hover:border-red">
                  {c} ↺
                </button>
              ))}
            </div>
          )}
        </details>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- live seat lookup */

function SeatLookup({ term, termLabel, suggestions }: { term: string; termLabel: string; suggestions: string[] }) {
  const [text, setText] = useState('');
  const [lookup, setLookup] = useState<LiveLookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check(courses: string[], fresh = false) {
    if (!term || !courses.length) return;
    setBusy(true);
    setError(null);
    try {
      setLookup(await fetchSections(term, courses, fresh));
    } catch (e) {
      setError(errorText(e, "Live seats couldn't be checked right now."));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const codes = text.split(/[,;]+/).map((c) => normalizeCourseCode(c)).filter((c): c is string => c !== null);
    if (!codes.length) {
      setError('Type a course code such as FINA 3301.');
      return;
    }
    void check(codes);
  }

  return (
    <section aria-labelledby="lookup-heading" className="border-t border-line px-6 py-5">
      <h2 id="lookup-heading" className={sectionHeading}>
        Check a course
      </h2>
      <p className="mt-1 text-sm text-muted">Every section{termLabel ? ` in ${termLabel}` : ''}, with open seats and waitlists right now.</p>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <label htmlFor="lookup-course" className="sr-only">
          Course codes
        </label>
        <input id="lookup-course" value={text} onChange={(e) => setText(e.target.value)} placeholder="FINA 3301, ECON 1116" className={`${field} mt-0 flex-1`} />
        <button type="submit" disabled={busy || !term} className="rounded-md border border-ink px-3 py-1.5 text-sm font-medium text-ink disabled:opacity-60">
          {busy ? 'Checking…' : 'Check'}
        </button>
      </form>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((c) => (
            <button key={c} type="button" onClick={() => check([c])} className="rounded-full border border-line px-2 py-0.5 text-xs text-ink hover:border-red">
              {c}
            </button>
          ))}
        </div>
      )}
      {error && <p className="mt-3 text-sm text-red-ink">{error}</p>}
      {lookup && (
        <div className="mt-4 space-y-5">
          <p className="text-xs text-muted">
            Checked {clock(lookup.checkedAt)} · {lookup.source === 'SEARCHNEU' ? 'SearchNEU (may be up to a day old)' : "Northeastern's class search"}{' '}
            <button type="button" onClick={() => check(lookup.courses.map((c) => c.course), true)} className="ml-1 underline underline-offset-2 hover:text-red-ink">
              Refresh
            </button>
          </p>
          {lookup.problem && <p className="rounded-md border border-red/40 bg-red-wash px-3 py-2 text-sm text-ink">{lookup.problem}</p>}
          {lookup.courses.map((c) => (
            <div key={c.course}>
              <p className="text-sm text-ink">
                <span className="font-semibold">{c.course}</span> {c.title ?? ''}
                {c.offered && (
                  <span className="text-muted">
                    {' '}
                    · {c.sections.filter((s) => s.status === 'OPEN').length} of {c.sections.length} sections open
                  </span>
                )}
              </p>
              {!c.offered ? (
                <p className="mt-1 text-sm text-muted">Not offered in {termLabel || 'this term'}.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[460px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-ink text-ink">
                        <th className="py-1.5 pr-3 font-semibold">CRN</th>
                        <th className="py-1.5 pr-3 font-semibold">When</th>
                        <th className="py-1.5 pr-3 font-semibold">Where</th>
                        <th className="py-1.5 pr-3 font-semibold">Seats</th>
                        <th className="py-1.5 font-semibold">Waitlist</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...c.sections]
                        .sort((a, b) => (a.status === b.status ? 0 : a.status === 'OPEN' ? -1 : b.status === 'OPEN' ? 1 : a.status === 'WAITLIST' ? -1 : 1))
                        .map((s) => (
                          <tr key={s.crn} className="border-b border-line align-top">
                            <td className="py-1.5 pr-3 tabular text-ink">{s.crn}</td>
                            <td className="py-1.5 pr-3 text-ink">
                              {formatMeetings(s.meetings)}
                              {s.instructor && <span className="block text-muted">{s.instructor}</span>}
                            </td>
                            <td className="py-1.5 pr-3 text-muted">
                              {s.campus}
                              {s.meetings[0]?.where ? <span className="block">{s.meetings[0].where}</span> : null}
                            </td>
                            <td className="py-1.5 pr-3">
                              <SeatBadge s={s} />
                              <span className="block text-muted tabular">
                                {Math.max(0, s.seatsOpen)} of {s.capacity}
                              </span>
                            </td>
                            <td className="py-1.5 text-muted tabular">{s.waitCapacity ? `${s.waitTaken} of ${s.waitCapacity}` : 'None'}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
