'use client';
/**
 * The Husky Plan on the Degree audit tab: the schedules the student picked in Class openings,
 * term by term, with what each course fills and the semester hours after the plan.
 */
import { formatSh, plural } from '@/shared/format';
import { formatMeetings } from '@/shared/schedule/time';
import { plannedCredits, termCredits } from '@/shared/schedule/husky-plan';
import { toneClass, WeekGrid } from '@/shared/components/WeekGrid';
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import type { PlannedTerm } from '@/shared/types/plan';
import { CREDIT_RULES } from '@/shared/policy/nu-curriculum';

interface Props {
  audit: ParsedDegreeAudit;
  /** Planned terms with courses already on the audit removed (activePlan). */
  plan: PlannedTerm[];
  onCite: (id: string) => void;
  onRemoveTerm: (term: string) => void;
  onShowClassOpenings: () => void;
  busy: boolean;
  /** Co-op terms from the planning details ("Spring 2027"). */
  coopTerms?: readonly string[];
}

const sectionHeading = 'font-display text-lg font-semibold text-ink';
const CO_OP_MAX_SH = CREDIT_RULES.coopCourseLimitSh;
const pickedOn = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) || d.getTime() === 0 ? null : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export function HuskyPlanSection({ audit, plan, onCite, onRemoveTerm, onShowClassOpenings, busy, coopTerms = [] }: Props) {
  const { required, earned, inProgress } = audit.credits;
  const planSh = plannedCredits(plan);
  const after = earned + inProgress + planSh;
  const left = Math.max(0, required - after);

  return (
    <section id="husky-plan" aria-labelledby="plan-heading" className="border-t border-line px-6 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="plan-heading" className={sectionHeading}>
          Husky Plan
        </h2>
        <button type="button" onClick={onShowClassOpenings} className="text-sm text-red-ink underline underline-offset-2">
          {plan.length ? 'Plan another term' : 'Open Class openings'}
        </button>
      </div>

      {!plan.length ? (
        <p className="mt-1 text-sm text-muted">Pick a schedule in Class openings and it shows up here, counted against your requirements and semester hours.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-text">
            With this plan you reach <span className="font-semibold text-ink tabular">{formatSh(after)}</span> of {formatSh(required)} SH ({formatSh(earned)} earned, {formatSh(inProgress)} in progress, {formatSh(planSh)} planned).{' '}
            {left > 0 ? <>About {plural(Math.ceil(left / 4), 'more course')} ({formatSh(left)} SH) still to plan.</> : 'That covers the total hours you need.'}
          </p>
          <div className="mt-4 space-y-6">
            {plan.map((t) => {
              const picked = pickedOn(t.chosenAt);
              return (
                <article key={t.term} aria-label={`${t.term} plan`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-semibold text-ink">
                      {t.term}
                      <span className="ml-2 text-sm font-normal text-muted">
                        {t.optionLabel} · {formatSh(termCredits(t))} SH{picked ? ` · picked ${picked}` : ''}
                      </span>
                    </h3>
                    <span className="flex gap-3 text-xs">
                      <button type="button" onClick={onShowClassOpenings} className="text-muted underline underline-offset-2 hover:text-red-ink">
                        Change
                      </button>
                      <button type="button" disabled={busy} onClick={() => onRemoveTerm(t.term)} className="text-muted underline underline-offset-2 hover:text-red-ink disabled:opacity-60">
                        Remove
                      </button>
                    </span>
                  </div>
                  {coopTerms.includes(t.term) && termCredits(t) > CO_OP_MAX_SH && (
                    <p className="mt-1 text-xs text-red-ink">
                      {t.term} is a co-op term in your planning details. More than {CO_OP_MAX_SH} SH alongside full-time co-op needs a petition approved before the term starts.
                    </p>
                  )}
                  <div className="mt-2">
                    <WeekGrid compact blocks={t.sections.map((s, i) => ({ key: s.crn, label: s.course, tone: i, meetings: s.meetings, dashed: s.waitlisted, detail: s.title ?? undefined }))} caption={`${t.term} weekly schedule`} />
                  </div>
                  <ul className="mt-3">
                    {t.sections.map((s, i) => (
                      <li key={s.crn} className="flex gap-3 border-t border-line py-2">
                        <span aria-hidden className={`tone-dot ${toneClass(i)} mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-ink">
                            <span className="font-semibold">{s.course}</span> {s.title}
                            <span className="text-muted"> · {formatSh(s.credits)} SH · CRN {s.crn}</span>
                          </p>
                          <p className="text-xs text-muted">
                            {formatMeetings(s.meetings)}
                            {s.instructor ? ` · ${s.instructor}` : ''}
                          </p>
                          {(s.countsToward.length > 0 || s.nupath.length > 0) && (
                            <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-text">
                              {s.countsToward.map((f) => (
                                <button key={f.id} type="button" className="cite-chip" onClick={() => onCite(f.id)} title={`See ${f.requirement} on your audit`}>
                                  {f.requirement} · {f.id}
                                </button>
                              ))}
                              {s.nupath.length > 0 && <span className="text-muted">NUpath {s.nupath.join(', ')}</span>}
                            </p>
                          )}
                          {(s.waitlisted || s.checkPrerequisites) && (
                            <p className="mt-0.5 text-xs text-red-ink">
                              {[s.waitlisted ? 'Waitlisted when picked' : '', s.checkPrerequisites ? 'Check prerequisites' : ''].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-muted">A plan doesn&apos;t hold seats. Register in Student Hub when your time ticket opens; seats may change before then.</p>
        </>
      )}
    </section>
  );
}
