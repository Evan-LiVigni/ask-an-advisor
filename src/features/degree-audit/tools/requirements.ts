/** get_remaining_requirements: open audit items for a category, with options and eligibility. */
import type { ParsedDegreeAudit, RequirementBlock, RequirementCategory } from '@/shared/types/audit';
import { describePattern, patternMatches } from '@/shared/academic/patterns';
import { prettyTitle } from '@/shared/format';
import { getPolicyById } from '@/shared/policy/nu-curriculum';
import { evaluateCoursePrerequisites } from '@/features/degree-audit/tools/prerequisites';
import { auditPrereqRecords, collectOpenItems, type OpenItem } from '@/features/degree-audit/tools/records';
import type { ToolContext } from '@/shared/tools/tool-context';

export type Eligibility = 'ELIGIBLE_NOW' | 'ELIGIBLE_AFTER_IN_PROGRESS' | 'NOT_YET' | 'CHECK_MANUALLY' | 'NO_PREREQ_DATA' | 'ALREADY_TAKEN';

type Scope = RequirementCategory[] | 'ALL' | 'NUPATH';

const ALIASES: Record<string, Scope> = {
  all: 'ALL', everything: 'ALL', remaining: 'ALL', degree: 'ALL',
  nupath: 'NUPATH', 'nu path': 'NUPATH', 'gen ed': 'NUPATH', 'general education': 'NUPATH',
  major: ['MAJOR'], 'business core': ['MAJOR'], business: ['MAJOR'], supporting: ['MAJOR'], core: ['MAJOR'],
  concentration: ['CONCENTRATION'], concentrations: ['CONCENTRATION'],
  minor: ['MINOR'], minors: ['MINOR'],
  coop: ['COOP'], 'co-op': ['COOP'], experiential: ['COOP'],
  university: ['UNIVERSITY'], writing: ['UNIVERSITY'],
  electives: ['ELECTIVES'], 'general electives': ['ELECTIVES'],
  gpa: ['GPA'], total_hours: ['TOTAL_HOURS'], 'total hours': ['TOTAL_HOURS'], credits: ['TOTAL_HOURS'],
};

function eligibilityFor(code: string, audit: ParsedDegreeAudit, ctx: ToolContext, taken: Set<string>): { eligibility: Eligibility; missing?: string[] } {
  if (taken.has(code)) return { eligibility: 'ALREADY_TAKEN' };
  const { snapshot } = evaluateCoursePrerequisites(code, auditPrereqRecords(audit), null, ctx.catalog);
  switch (snapshot.status) {
    case 'NO_DATA':
      return { eligibility: 'NO_PREREQ_DATA' };
    case 'NONE_LISTED':
    case 'SATISFIED':
      return { eligibility: 'ELIGIBLE_NOW' };
    case 'SATISFIED_PENDING_IN_PROGRESS':
      return { eligibility: 'ELIGIBLE_AFTER_IN_PROGRESS' };
    case 'NEEDS_MANUAL_CHECK':
      return { eligibility: 'CHECK_MANUALLY' };
    default:
      return { eligibility: 'NOT_YET', missing: snapshot.missing };
  }
}

function describeItem(item: OpenItem, audit: ParsedDegreeAudit, ctx: ToolContext, taken: Set<string>): Record<string, unknown> {
  const byKey = new Map(audit.courses.map((c) => [c.key, c]));
  const applied = item.courseKeys
    .map((k) => byKey.get(k))
    .filter((c): c is NonNullable<typeof c> => c !== undefined)
    .map((c) => ({ course: c.courseCode, term: c.term?.label ?? null, grade: c.grade, status: c.status }));
  const options: Array<Record<string, unknown>> = [];
  let alreadyTaken = 0;
  for (const p of item.selectFrom) {
    if (p.kind !== 'EXACT') continue;
    const code = `${p.subject} ${p.number}`;
    if (item.notFrom.some((n) => patternMatches(n, code) === true)) continue;
    if (taken.has(code)) {
      alreadyTaken += 1;
      continue;
    }
    const entry = ctx.catalog.get(code);
    const e = eligibilityFor(code, audit, ctx, taken);
    options.push({ course: code, title: entry?.title || null, hours: entry?.hoursText ?? null, eligibility: e.eligibility, ...(e.missing?.length ? { missing: e.missing } : {}) });
  }
  return {
    id: item.id,
    requirement: prettyTitle(item.blockTitle),
    item: prettyTitle(item.label),
    status: item.status,
    needs: item.needs?.text ?? null,
    nupath: item.nupath,
    alternative_to_previous: item.alternativeToPrevious,
    applied_courses: applied,
    options: options.slice(0, 40),
    options_total: options.length,
    options_already_taken: alreadyTaken,
    other_patterns: item.selectFrom.filter((p) => p.kind !== 'EXACT').map(describePattern),
    not_from: item.notFrom.map(describePattern),
    notes: item.notes,
    cite: `[§${item.id}]`,
  };
}

function nupathView(audit: ParsedDegreeAudit, ctx: ToolContext, taken: Set<string>): Record<string, unknown> {
  const subs = new Map(audit.requirements.flatMap((b) => b.subRequirements.map((s) => [s.id, s] as const)));
  const items = audit.nupath
    .filter((n) => n.status !== 'SATISFIED')
    .map((n) => {
      const sub = n.source?.subRequirementId ? subs.get(n.source.subRequirementId) : undefined;
      const catalogOptions = ctx.catalog
        .withAttribute(n.code)
        .filter((c) => !taken.has(c.code))
        .slice(0, 12)
        .map((c) => ({ course: c.code, title: c.title || null, nupath: c.nupath, eligibility: eligibilityFor(c.code, audit, ctx, taken).eligibility }));
      return {
        code: n.code,
        name: n.name,
        status: n.status,
        needs: n.needs?.text ?? null,
        courses_so_far: n.satisfiedBy,
        audit_options: sub ? sub.selectFrom.map(describePattern) : [],
        catalog_courses_with_attribute: catalogOptions,
        cite: n.source ? `[§${n.source.subRequirementId ?? n.source.requirementId}]` : null,
      };
    });
  return {
    category_requested: 'nupath',
    satisfied: audit.nupath.filter((n) => n.status === 'SATISFIED').map((n) => n.code),
    open_count: items.length,
    open_items: items,
    rules: [
      ...(getPolicyById('nupath-double-counting')?.rules ?? []),
      ...(getPolicyById('nupath-pass-fail')?.rules ?? []),
      ...(getPolicyById('nupath-transfer')?.rules ?? []),
    ],
    note: 'catalog_courses_with_attribute lists only courses in the loaded catalog data. Banner "Browse Classes" can filter every section by NUpath attribute.',
  };
}

export function getRemainingRequirements(rawCategory: string, ctx: ToolContext): Record<string, unknown> {
  const audit = ctx.audit;
  if (!audit) return { error: 'No degree audit is attached. Ask the student to upload one from Student Hub → My Degree Audit.' };
  const query = rawCategory.trim() || 'all';
  const key = query.toLowerCase();
  const taken = new Set(audit.courses.filter((c) => c.countsTowardEarned || c.countsTowardInProgress).map((c) => c.courseCode));

  const alias = ALIASES[key];
  if (alias === 'NUPATH') return nupathView(audit, ctx, taken);

  let blocks: RequirementBlock[];
  let matched: string;
  let onlyItem: string | null = null;
  if (alias === 'ALL' || alias === undefined) {
    blocks = [];
    matched = '';
  } else {
    blocks = audit.requirements.filter((b) => alias.includes(b.category));
    matched = `${alias.join(', ')} requirements`;
  }
  if (alias === undefined && /^R\d{2}(?:\.\d+)?$/i.test(query)) {
    const id = query.toUpperCase();
    blocks = audit.requirements.filter((b) => b.id === id.split('.')[0]);
    onlyItem = id.includes('.') ? id : null;
    matched = blocks.length ? `${blocks[0].id} ${prettyTitle(blocks[0].title)}` : '';
  } else if (alias === undefined) {
    const needle = key.replace(/\s+(concentration|minor|requirements?)$/, '').trim();
    blocks = audit.requirements.filter((b) => b.title.toLowerCase().includes(needle));
    matched = blocks.length ? blocks.map((b) => `${b.id} ${prettyTitle(b.title)}`).join('; ') : '';
  }
  let fallbackNote: string | null = null;
  if (alias === 'ALL' || !blocks.length) {
    if (alias !== 'ALL') fallbackNote = `No requirement matched "${query}", so every open requirement is listed.`;
    blocks = audit.requirements.filter((b) => !['TOTAL_HOURS', 'GPA', 'NUPATH'].includes(b.category));
    matched = 'All open requirements (total hours and NUpath summarized separately)';
  }

  const open = collectOpenItems(blocks).filter((i) => !onlyItem || i.id === onlyItem);
  const result: Record<string, unknown> = {
    category_requested: query,
    matched,
    ...(fallbackNote ? { note_on_match: fallbackNote } : {}),
    open_count: open.length,
    complete_blocks: blocks.filter((b) => b.status === 'OK').map((b) => `${b.id} ${prettyTitle(b.title)}`),
    open_items: open.map((i) => describeItem(i, audit, ctx, taken)),
    note: 'A course on a SELECT FROM list can count toward that item, but DARS decides where it finally applies. Concentration notes set double-count limits.',
  };
  if (alias === 'ALL' || fallbackNote) {
    const totals = audit.requirements.find((b) => b.category === 'TOTAL_HOURS');
    result.total_hours = {
      required: audit.credits.required,
      earned: audit.credits.earned,
      in_progress: audit.credits.inProgress,
      remaining: audit.credits.remainingAfterInProgress,
      cite: totals ? `[§${totals.id}]` : null,
    };
    result.nupath_open = audit.nupath.filter((n) => n.status !== 'SATISFIED').map((n) => ({ code: n.code, status: n.status }));
  }
  return result;
}
