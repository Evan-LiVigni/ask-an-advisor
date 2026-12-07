'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { describePattern } from '@/shared/academic/patterns';
import { activePlan, planFillsByRequirement, planNupath, plannedCredits, withoutPlannedTerm, type PlanCourseRef } from '@/shared/schedule/husky-plan';
import { HuskyPlanSection } from '@/features/degree-audit/components/HuskyPlan';
import { formatSh, monthYear, plural, prettyTitle } from '@/shared/format';
import { CLASS_STANDING_THRESHOLDS, NUPATH_ATTRIBUTES } from '@/shared/policy/nu-curriculum';
import { buildTimeline, type TimelineTerm } from '@/shared/timeline';
import type { AuditCourse, NUpathStatusEntry, ParsedDegreeAudit, RequirementBlock, StudentContext, SubRequirement } from '@/shared/types/audit';

interface Props {
  audit: ParsedDegreeAudit;
  context: StudentContext;
  highlightId: string | null;
  onCite: (id: string) => void;
  onSaveContext: (context: StudentContext) => Promise<void>;
  canAssist: boolean;
  assistBusy: boolean;
  onAssist: () => void;
  /** Opens the Class openings tab (to plan or change a term). */
  onShowClassOpenings: () => void;
}

const sectionHeading = 'font-display text-lg font-semibold text-ink';

export function AuditPanel({ audit, context, highlightId, onCite, onSaveContext, canAssist, assistBusy, onAssist, onShowClassOpenings }: Props) {
  const timeline = useMemo(() => buildTimeline(audit, context, new Date()), [audit, context]);
  const plan = useMemo(() => activePlan(context.huskyPlan, audit), [audit, context.huskyPlan]);
  const planFills = useMemo(() => planFillsByRequirement(plan), [plan]);
  const plannedNupath = useMemo(() => planNupath(plan), [plan]);
  const [planBusy, setPlanBusy] = useState(false);
  const low = audit.parseReport.confidence === 'LOW';

  async function removeTerm(term: string) {
    setPlanBusy(true);
    try {
      await onSaveContext({ ...context, huskyPlan: withoutPlannedTerm(context.huskyPlan, term) });
    } finally {
      setPlanBusy(false);
    }
  }

  return (
    <div className="pb-12">
      <ProgramHeader audit={audit} />
      {low && (
        <div className="mx-6 mb-4 rounded-lg border border-red/40 bg-red-wash px-4 py-3 text-sm text-ink">
          <p className="font-semibold text-red-ink">Parts of this audit weren't recognized.</p>
          <p className="mt-1">Check the figures below against your audit before relying on them. {canAssist ? 'AI-assisted reading can retry unusual layouts; every line it returns is checked against your file.' : 'Running a fresh audit and saving it as PDF or HTML often helps.'}</p>
          {canAssist && (
            <button type="button" onClick={onAssist} disabled={assistBusy} className="mt-2 rounded-md bg-red px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60">
              {assistBusy ? 'Rereading…' : 'Try AI-assisted reading'}
            </button>
          )}
        </div>
      )}
      <CreditGrid audit={audit} onCite={onCite} planned={plannedCredits(plan)} />
      <TermRibbon terms={timeline} />
      <HuskyPlanSection audit={audit} plan={plan} onCite={onCite} onRemoveTerm={removeTerm} onShowClassOpenings={onShowClassOpenings} busy={planBusy} />
      <NupathGrid entries={audit.nupath} onCite={onCite} planned={plannedNupath} />
      <RequirementList audit={audit} highlightId={highlightId} planFills={planFills} />
      <PlanningDetails context={context} onSave={onSaveContext} />
      <ParseReportPanel audit={audit} />
    </div>
  );
}

function ProgramHeader({ audit }: { audit: ParsedDegreeAudit }) {
  const h = audit.header;
  const grad = h.expectedGraduation;
  const gradText = grad ? `${monthYear(grad.month, grad.year) ?? grad.raw}${grad.status === 'IN_PROGRESS' ? ' (planned)' : grad.status === 'APPLIED' ? ' (applied)' : ''}` : 'Not on audit';
  const standing = audit.classStanding.charAt(0) + audit.classStanding.slice(1).toLowerCase();
  return (
    <div className="px-6 pb-5 pt-6">
      {h.isSample && <p className="mb-2 inline-block rounded bg-chip px-2 py-0.5 text-xs text-muted">Sample audit with synthetic data</p>}
      <h1 className="font-display text-2xl font-bold leading-tight text-ink">{prettyTitle(h.degree ?? h.majors[0] ?? 'Degree audit')}</h1>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <div className="col-span-2">
          <dt className="text-muted">Concentrations</dt>
          <dd className="text-ink">{h.concentrations.length ? h.concentrations.map(prettyTitle).join(', ') : 'None listed'}</dd>
        </div>
        <div>
          <dt className="text-muted">Graduation</dt>
          <dd className="text-ink">{gradText}</dd>
        </div>
        <div>
          <dt className="text-muted">Standing</dt>
          <dd className="text-ink">
            {standing}
            {h.catalogYear ? <span className="text-muted">, catalog {h.catalogYear}</span> : null}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function CreditGrid({ audit, onCite, planned }: { audit: ParsedDegreeAudit; onCite: (id: string) => void; planned: number }) {
  const { required, earned, inProgress, remainingAfterInProgress } = audit.credits;
  const cells = Math.max(1, Math.ceil(required / 4));
  const totalsId = audit.requirements.find((b) => b.category === 'TOTAL_HOURS')?.id ?? null;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const ticks = CLASS_STANDING_THRESHOLDS.filter((t) => t.minimumSh > 0 && t.minimumSh < required).sort((a, b) => a.minimumSh - b.minimumSh);
  return (
    <section aria-labelledby="sh-heading" className="border-t border-line px-6 py-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="sh-heading" className={sectionHeading}>
          Semester hours
        </h2>
        {totalsId && (
          <button type="button" className="cite-chip" onClick={() => onCite(totalsId)}>
            § {totalsId} on your audit
          </button>
        )}
      </div>
      <p className="mt-1 text-sm text-muted">Each square is one 4 SH course; {formatSh(required)} SH are required.</p>
      <div
        role="img"
        aria-label={`${formatSh(earned)} of ${formatSh(required)} semester hours earned, ${formatSh(inProgress)} in progress, ${planned ? `${formatSh(planned)} planned, ` : ''}${formatSh(remainingAfterInProgress)} still needed`}
        className="mt-4 grid gap-[3px]"
        style={{ gridTemplateColumns: `repeat(${cells}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: cells }, (_, i) => {
          const start = i * 4;
          const e = clamp((earned - start) / 4);
          const ip = clamp((earned + inProgress - start) / 4) - e;
          const pl = clamp((earned + inProgress + planned - start) / 4) - e - ip;
          return (
            <div key={i} className="relative aspect-[3/5] overflow-hidden rounded-[2px] border border-line bg-panel">
              {e > 0 && <div className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${e * 100}%` }} />}
              {ip > 0 && <div className="hatch absolute inset-y-0" style={{ left: `${e * 100}%`, width: `${ip * 100}%` }} />}
              {pl > 0 && <div className="absolute inset-y-0 bg-red/30" style={{ left: `${(e + ip) * 100}%`, width: `${pl * 100}%` }} />}
            </div>
          );
        })}
      </div>
      <div className="relative mt-1.5 h-9 text-[11px] text-muted" aria-hidden>
        {ticks.map((t) => (
          <span key={t.standing} className="absolute top-0 border-l border-muted pl-1 pt-1 leading-tight" style={{ left: `${(t.minimumSh / required) * 100}%` }}>
            {t.standing.charAt(0) + t.standing.slice(1).toLowerCase()}
            <span className="block tabular">{t.minimumSh}</span>
          </span>
        ))}
      </div>
      <dl className={`mt-3 grid gap-3 ${planned > 0 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
        <Legend swatch="bg-ink" label="Earned" value={earned} />
        <Legend swatch="hatch border border-ink" label="In progress" value={inProgress} />
        {planned > 0 && <Legend swatch="bg-red/30" label="Husky Plan" value={planned} />}
        <Legend swatch="border border-line bg-panel" label="Still needed" value={remainingAfterInProgress} emphasize />
      </dl>
    </section>
  );
}

function Legend({ swatch, label, value, emphasize }: { swatch: string; label: string; value: number; emphasize?: boolean }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-sm text-muted">
        <span className={`inline-block h-3 w-3 rounded-[2px] ${swatch}`} />
        {label}
      </dt>
      <dd className={`mt-0.5 font-display text-xl font-bold tabular ${emphasize ? 'text-red-ink' : 'text-ink'}`}>
        {formatSh(value)}
        <span className="ml-1 font-sans text-sm font-normal text-muted">SH</span>
      </dd>
    </div>
  );
}

function termCard(t: TimelineTerm): string {
  const base = 'w-[104px] shrink-0 rounded-md border p-2.5 text-xs';
  switch (t.kind) {
    case 'coop':
      return `${base} border-transparent bg-red-wash`;
    case 'transfer':
      return `${base} border-transparent bg-chip`;
    case 'current':
    case 'registered':
      return `${base} border-ink border-[1.5px] bg-panel`;
    case 'planned':
      return `${base} border-dashed border-red/60 bg-panel`;
    case 'open':
      return `${base} border-dashed border-line`;
    default:
      return `${base} border-line bg-panel`;
  }
}

function TermRibbon({ terms }: { terms: TimelineTerm[] }) {
  if (!terms.length) return null;
  return (
    <section aria-labelledby="terms-heading" className="border-t border-line py-5">
      <div className="flex items-baseline justify-between gap-4 px-6">
        <h2 id="terms-heading" className={sectionHeading}>
          Term by term
        </h2>
        <p className="text-xs text-muted">Co-op terms shaded red, Husky Plan terms outlined red</p>
      </div>
      <ol className="mt-3 flex gap-2 overflow-x-auto px-6 pb-2">
        {terms.map((t) => (
          <li key={t.label} className={termCard(t)}>
            <p className={t.kind === 'coop' || t.kind === 'planned' ? 'text-red-ink' : 'text-muted'}>{t.season}</p>
            <p className="text-sm font-semibold text-ink tabular">{t.year ?? 'Credit'}</p>
            <ul className="mt-2 min-h-[2.5rem] space-y-0.5">
              {t.kind === 'coop' && <li className="font-medium text-red-ink">Co-op</li>}
              {t.courses.slice(0, 5).map((c) => (
                <li key={c.code} className="flex items-center gap-1.5 text-ink tabular">
                  <span aria-hidden className={`inline-block h-1.5 w-1.5 rounded-[1px] ${c.status === 'IN_PROGRESS' ? 'hatch border border-ink' : c.status === 'PLANNED' ? 'bg-red/40 ring-1 ring-red' : 'bg-ink'}`} />
                  {c.code}
                </li>
              ))}
              {t.courses.length > 5 && <li className="text-muted">+{t.courses.length - 5} more</li>}
              {t.kind === 'open' && <li className="text-muted">Open</li>}
            </ul>
            <p className="mt-2 text-muted tabular">{t.credits > 0 ? `${formatSh(t.credits)} SH` : t.kind === 'open' ? (t.isHalf ? 'Half term' : 'Semester') : '\u00a0'}</p>
            {t.isTarget && <p className="mt-1 border-t border-red pt-1 font-medium text-red-ink">Graduation</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function nupathTile(n: NUpathStatusEntry, planned: boolean): string {
  const base = 'relative h-full min-h-[4.75rem] w-full rounded-md p-1.5 text-left';
  if (n.status === 'SATISFIED') return `${base} bg-ink text-panel`;
  if (n.status === 'IN_PROGRESS') return `${base} border-[1.5px] border-ink bg-panel text-ink`;
  if (n.status === 'REMAINING' && planned) return `${base} border-[1.5px] border-dashed border-red bg-red-wash/50 text-ink hover:border-red`;
  if (n.status === 'REMAINING') return `${base} border border-line bg-panel text-ink hover:border-red`;
  return `${base} border border-dashed border-line text-muted`;
}

function NupathGrid({ entries, onCite, planned }: { entries: NUpathStatusEntry[]; onCite: (id: string) => void; planned: Map<string, PlanCourseRef[]> }) {
  const done = entries.filter((n) => n.status === 'SATISFIED').length;
  return (
    <section aria-labelledby="nupath-heading" className="border-t border-line px-6 py-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="nupath-heading" className={sectionHeading}>
          NUpath
        </h2>
        <p className="text-sm text-muted tabular">{done} of {entries.length} complete</p>
      </div>
      <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-1.5">
        {entries.map((n) => {
          const cite = n.source ? n.source.subRequirementId ?? n.source.requirementId : null;
          const plannedBy = n.status === 'REMAINING' ? (planned.get(n.code) ?? []) : [];
          const state = n.status === 'SATISFIED' ? 'complete' : n.status === 'IN_PROGRESS' ? 'in progress' : plannedBy.length ? `in your Husky Plan (${plannedBy.map((p) => `${p.course}, ${p.term}`).join('; ')})` : n.status === 'REMAINING' ? 'still needed' : 'not on audit';
          return (
            <li key={n.code} className="flex">
              <button
                type="button"
                disabled={!cite}
                onClick={() => cite && onCite(cite)}
                title={`${n.name}: ${state}${n.satisfiedBy.length ? ` (${n.satisfiedBy.join(', ')})` : ''}`}
                aria-label={`${n.code}, ${n.name}, ${state}`}
                className={nupathTile(n, plannedBy.length > 0)}
              >
                {n.status === 'IN_PROGRESS' && <span aria-hidden className="hatch absolute inset-x-0 top-0 h-1.5 rounded-t-[4px]" />}
                {n.status === 'REMAINING' && !plannedBy.length && <span aria-hidden className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-red" />}
                {plannedBy.length > 0 && <span className="absolute right-1.5 top-1 text-[9.5px] font-medium text-red-ink">Planned</span>}
                <span className="block pt-0.5 text-sm font-semibold">{n.code}</span>
                <span className={`mt-0.5 block text-[10.5px] leading-tight ${n.status === 'SATISFIED' ? 'opacity-75' : 'text-muted'}`}>{NUPATH_ATTRIBUTES[n.code].shortName.replace(/\//g, '/\u200b')}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-ink" />Complete</span>
        <span className="flex items-center gap-1.5"><span className="hatch h-2.5 w-2.5 rounded-[2px] border border-ink" />In progress</span>
        <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-red" />Still needed</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] border border-dashed border-red" />In your Husky Plan</span>
      </p>
    </section>
  );
}

function StatusGlyph({ status, small }: { status: string; small?: boolean }) {
  const size = small ? 'h-2.5 w-2.5' : 'h-3 w-3';
  if (status === 'OK' || status === 'COMPLETE' || status === 'NA' || status === 'NOT_APPLICABLE') return <span role="img" aria-label="Complete" className={`${size} mt-1.5 inline-block shrink-0 rounded-full bg-ink`} />;
  if (status === 'IP' || status === 'IN_PROGRESS') return <span role="img" aria-label="In progress" className={`${size} hatch mt-1.5 inline-block shrink-0 rounded-full border border-ink`} />;
  if (status === 'OPT') return <span role="img" aria-label="Optional" className={`${size} mt-1.5 inline-block shrink-0 rounded-full border border-dashed border-muted`} />;
  return <span role="img" aria-label="Not complete" className={`${size} mt-1.5 inline-block shrink-0 rounded-full border-2 border-red`} />;
}

function blockSummary(b: RequirementBlock): string {
  if (b.category === 'GPA' && b.gpa?.value != null) return `GPA ${b.gpa.value.toFixed(3)}${b.notes[0] ? `; ${b.notes[0].toLowerCase()}` : ''}`;
  if (b.status === 'OK') return 'Complete';
  if (b.status === 'OPT') return b.earnedHours != null ? `${formatSh(b.earnedHours)} SH, counts toward the total only` : 'Informational';
  const open = b.subRequirements.filter((s) => s.status === 'INCOMPLETE').length;
  const ip = b.subRequirements.filter((s) => s.status === 'IN_PROGRESS').length;
  const parts = [open ? `${plural(open, 'part')} open` : '', ip ? `${ip} in progress` : ''].filter(Boolean);
  return parts.join(', ') || (b.needs ? `Needs ${b.needs.text}` : b.status === 'IP' ? 'Complete once in-progress courses finish' : 'Not complete');
}

function CourseChip({ c }: { c: AuditCourse }) {
  const ip = c.status === 'IN_PROGRESS';
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-line px-1.5 py-0.5 text-xs text-ink tabular">
      <span aria-hidden className={`inline-block h-1.5 w-1.5 rounded-[1px] ${ip ? 'hatch border border-ink' : 'bg-ink'}`} />
      {c.courseCode}
      <span className="text-muted">{ip ? 'in progress' : c.grade === 'T' ? 'transfer' : c.grade}</span>
    </span>
  );
}

function PlannedChip({ p }: { p: PlanCourseRef }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-dashed border-red/70 px-1.5 py-0.5 text-xs text-ink tabular" title="In your Husky Plan">
      <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-[1px] bg-red/40 ring-1 ring-red" />
      {p.course}
      <span className="text-muted">planned {p.term}</span>
    </span>
  );
}

function SubRow({ s, courses, highlighted, planned }: { s: SubRequirement; courses: AuditCourse[]; highlighted: boolean; planned: PlanCourseRef[] }) {
  const options = s.selectFrom.map(describePattern);
  return (
    <li id={`audit-${s.id}`} className={`-mx-2 rounded-md px-2 py-2 ${highlighted ? 'flash' : ''}`}>
      <div className="flex items-start gap-2.5">
        <StatusGlyph status={s.status} small />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink">
            {prettyTitle(s.label)}
            {s.alternativeToPrevious && <span className="ml-1 text-xs text-muted">(or the part above)</span>}
          </p>
          {s.needs && s.status !== 'COMPLETE' && <p className="text-xs font-medium text-red-ink">Needs {s.needs.text}</p>}
          {(courses.length > 0 || planned.length > 0) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {courses.map((c) => (
                <CourseChip key={c.key} c={c} />
              ))}
              {planned.map((p) => (
                <PlannedChip key={`${p.term}-${p.crn}`} p={p} />
              ))}
            </div>
          )}
          {options.length > 0 && s.status !== 'COMPLETE' && (
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Choose from {options.slice(0, 12).join(', ')}
              {options.length > 12 ? `, and ${options.length - 12} more` : ''}
            </p>
          )}
        </div>
        <span className="mt-0.5 text-[11px] text-muted tabular">{s.id}</span>
      </div>
    </li>
  );
}

/** Planned courses that fill this block or any of its parts. */
function plannedIn(b: RequirementBlock, planFills: Map<string, PlanCourseRef[]>): number {
  const ids = [b.id, ...b.subRequirements.map((s) => s.id)];
  return new Set(ids.flatMap((id) => (planFills.get(id) ?? []).map((p) => `${p.term}|${p.crn}`))).size;
}

function RequirementList({ audit, highlightId, planFills }: { audit: ParsedDegreeAudit; highlightId: string | null; planFills: Map<string, PlanCourseRef[]> }) {
  const byKey = useMemo(() => new Map(audit.courses.map((c) => [c.key, c])), [audit]);
  const blocks = audit.requirements.filter((b) => b.category !== 'TOTAL_HOURS');
  const open = blocks.filter((b) => b.status === 'NO' || b.status === 'IP');
  const rest = blocks.filter((b) => !(b.status === 'NO' || b.status === 'IP'));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(open.filter((b) => b.category !== 'NUPATH').map((b) => b.id)));

  useEffect(() => {
    if (!highlightId) return;
    const blockId = highlightId.split('.')[0];
    setExpanded((prev) => (prev.has(blockId) ? prev : new Set(prev).add(blockId)));
  }, [highlightId]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section aria-labelledby="req-heading" className="border-t border-line py-5">
      <div className="flex items-baseline justify-between gap-4 px-6">
        <h2 id="req-heading" className={sectionHeading}>
          Requirements
        </h2>
        <p className="text-sm text-muted">
          {open.length} open, {rest.length} complete
        </p>
      </div>
      <ul className="mt-2">
        {[...open, ...rest].map((b) => {
          const isOpen = expanded.has(b.id);
          return (
            <li key={b.id} id={`audit-${b.id}`} className={highlightId === b.id ? 'flash' : ''}>
              <button type="button" onClick={() => toggle(b.id)} aria-expanded={isOpen} className="flex w-full items-start gap-3 px-6 py-2.5 text-left hover:bg-chip">
                <StatusGlyph status={b.status} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink">{prettyTitle(b.title)}</span>
                  <span className={`block text-sm ${b.status === 'NO' ? 'text-red-ink' : 'text-muted'}`}>{blockSummary(b)}</span>
                  {(b.status === 'NO' || b.status === 'IP') && plannedIn(b, planFills) > 0 && (
                    <span className="block text-xs text-red-ink">{plannedIn(b, planFills)} planned in your Husky Plan</span>
                  )}
                </span>
                <span className="mt-0.5 text-xs text-muted tabular">{b.id}</span>
              </button>
              {isOpen && (b.subRequirements.length > 0 || b.courseKeys.length > 0) && (
                <div className="pb-2 pl-[52px] pr-6">
                  {b.notes.filter((n) => !/^Minimum GPA/.test(n)).map((n, i) => (
                    // Real audits repeat notes ("Complete the following (1) course:"), so the index keeps keys unique.
                    <p key={`${i}-${n}`} className="text-xs text-muted">{prettyTitle(n)}</p>
                  ))}
                  <ul>
                    {b.subRequirements.map((s) => (
                      <SubRow key={s.id} s={s} courses={s.courseKeys.map((k) => byKey.get(k)).filter((c): c is AuditCourse => c !== undefined)} highlighted={highlightId === s.id} planned={planFills.get(s.id) ?? []} />
                    ))}
                  </ul>
                  {b.subRequirements.length === 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {b.courseKeys.map((k) => byKey.get(k)).filter((c): c is AuditCourse => c !== undefined).map((c) => <CourseChip key={c.key} c={c} />)}
                      {(planFills.get(b.id) ?? []).map((p) => <PlannedChip key={`${p.term}-${p.crn}`} p={p} />)}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PlanningDetails({ context, onSave }: { context: StudentContext; onSave: (c: StudentContext) => Promise<void> }) {
  const [planningTerm, setPlanningTerm] = useState(context.planningTerm ?? '');
  const [coopTerms, setCoopTerms] = useState(context.coopTerms.join(', '));
  const [targetGraduation, setTargetGraduation] = useState(context.targetGraduation ?? '');
  const [international, setInternational] = useState(context.internationalStudent);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const input = 'mt-1 w-full rounded-md border border-line bg-panel px-3 py-1.5 text-sm text-ink';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setState('saving');
    try {
      await onSave({
        ...context,
        planningTerm: planningTerm.trim() || null,
        coopTerms: coopTerms.split(/[,;]/).map((s) => s.trim()).filter(Boolean),
        targetGraduation: targetGraduation.trim() || null,
        internationalStudent: international,
        notes: context.notes,
      });
      setState('saved');
    } catch {
      setState('error');
    }
  }

  return (
    <details className="border-t border-line px-6 py-4">
      <summary className={`${sectionHeading} cursor-pointer`}>Planning details</summary>
      <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-ink">
          Planning term
          <input value={planningTerm} onChange={(e) => setPlanningTerm(e.target.value)} className={input} placeholder="Fall 2027" />
        </label>
        <label className="text-sm text-ink">
          Co-op terms
          <input value={coopTerms} onChange={(e) => setCoopTerms(e.target.value)} className={input} placeholder="Spring 2027, Summer 1 2027" />
        </label>
        <label className="text-sm text-ink">
          Target graduation
          <input value={targetGraduation} onChange={(e) => setTargetGraduation(e.target.value)} className={input} placeholder="Spring 2028" />
        </label>
        <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
          <input type="checkbox" checked={international} onChange={(e) => setInternational(e.target.checked)} className="h-4 w-4 accent-[var(--red)]" />
          F-1 or J-1 visa (flags full-time enrollment rules)
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={state === 'saving'} className="rounded-md border border-ink px-3 py-1.5 text-sm font-medium text-ink disabled:opacity-60">
            Save details
          </button>
          <span className="text-xs text-muted" role="status">
            {state === 'saved' ? 'Saved' : state === 'error' ? 'Couldn’t save' : ''}
          </span>
        </div>
      </form>
    </details>
  );
}

function ParseReportPanel({ audit }: { audit: ParsedDegreeAudit }) {
  const r = audit.parseReport;
  return (
    <details open={r.confidence !== 'HIGH'} className="border-t border-line px-6 py-4">
      <summary className={`${sectionHeading} cursor-pointer`}>How this audit was read</summary>
      <p className="mt-2 text-sm text-text">
        {r.confidence === 'HIGH' ? 'High confidence' : r.confidence === 'MEDIUM' ? 'Medium confidence' : 'Low confidence'}, read {r.method === 'AI_ASSISTED' ? 'with AI assistance and verified line by line' : 'directly from the file'} ({r.sourceFormat}, {r.stats.requirementBlocks} requirements, {r.stats.uniqueCourses} course attempts).
      </p>
      <ul className="mt-3 space-y-2">
        {r.checks.map((c) => (
          <li key={c.id} className="flex gap-2.5 text-sm">
            <span aria-hidden className={`mt-0.5 w-4 shrink-0 text-center font-semibold ${c.passed === false ? 'text-red-ink' : 'text-ink'}`}>
              {c.passed === true ? '✓' : c.passed === false ? '!' : '–'}
            </span>
            <span>
              <span className="text-ink">{c.label}</span>
              <span className="block text-xs text-muted">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {r.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-red-ink">
          {r.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </details>
  );
}
