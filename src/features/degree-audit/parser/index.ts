/**
 * Degree audit ingestion pipeline: extract text → parse DARS lines → normalize → reconcile.
 * Produces the ParsedDegreeAudit used by the dashboard, the tools, and the advisor prompt.
 */
import type {
  AuditCourse,
  AuditSourceFormat,
  CreditSummary,
  GpaSummary,
  NUpathState,
  NUpathStatusEntry,
  ParsedDegreeAudit,
  ParseReport,
  RequirementBlock,
  RequirementStatus,
  SubRequirement,
  SubRequirementStatus,
} from '@/shared/types/audit';
import { CREDIT_RULES, NUPATH_ATTRIBUTES, NUPATH_ORDER, standingForEarnedSh } from '@/shared/policy/nu-curriculum';
import { detectNupathCode, parseDarsLines, type DarsParseOutput } from '@/features/degree-audit/parser/dars';
import { extractAuditText, normalizeLines, type RawAuditInput } from '@/features/degree-audit/parser/extract';
import { reconcileAudit } from '@/features/degree-audit/parser/reconcile';

export type { RawAuditInput } from '@/features/degree-audit/parser/extract';

const round2 = (n: number): number => Math.round(n * 100) / 100;
const sum = (values: number[]): number => round2(values.reduce((a, b) => a + b, 0));

export function buildCreditSummary(parsed: DarsParseOutput): CreditSummary {
  const { totals, courses } = parsed;
  const computedEarned = sum(courses.filter((c) => c.countsTowardEarned).map((c) => c.credits));
  const computedInProgress = sum(courses.filter((c) => c.countsTowardInProgress).map((c) => c.credits));
  const computedTransfer = sum(courses.filter((c) => c.countsTowardEarned && c.isTransfer).map((c) => c.credits));
  const earned = totals.earned ?? computedEarned;
  const inProgress = totals.inProgress ?? computedInProgress;

  let required: number;
  let requiredSource: CreditSummary['requiredSource'];
  if (totals.requiredFromTitle !== null) {
    required = totals.requiredFromTitle;
    requiredSource = 'AUDIT';
  } else if (totals.earned !== null && totals.needs !== null) {
    required = round2(totals.earned + (totals.inProgress ?? 0) + totals.needs);
    requiredSource = 'AUDIT';
  } else {
    required = CREDIT_RULES.minimumDegreeSh;
    requiredSource = 'DEFAULT';
  }

  return {
    required,
    requiredSource,
    earned,
    inProgress,
    remainingAfterInProgress: round2(Math.max(0, required - earned - inProgress)),
    remainingExcludingInProgress: round2(Math.max(0, required - earned)),
    auditNeeds: totals.needs,
    transferEarned: computedTransfer,
    northeasternEarned: round2(Math.max(0, earned - computedTransfer)),
    computed: { earned: computedEarned, inProgress: computedInProgress, transfer: computedTransfer },
    source: totals.blockId ? 'AUDIT_SUMMARY' : 'COMPUTED_FROM_COURSES',
  };
}

const CUMULATIVE_TITLE = /CUMULATIVE|OVERALL|UNIVERSITY|INSTITUTIONAL|NORTHEASTERN/i;
const SCOPED_TITLE = /BUSINESS|MAJOR|CONCENTRATION|MINOR|DEPARTMENT/i;

export function buildGpaSummary(parsed: DarsParseOutput): GpaSummary {
  const gpaBlocks = parsed.requirements.filter((b) => b.category === 'GPA');
  const block = gpaBlocks.find((b) => CUMULATIVE_TITLE.test(b.title)) ?? gpaBlocks.find((b) => !SCOPED_TITLE.test(b.title)) ?? null;
  const minNote = block?.notes.map((n) => /Minimum GPA (\d\.\d+)/.exec(n)).find((m): m is RegExpExecArray => m !== null);
  const requiredMinimum = minNote ? Number.parseFloat(minNote[1]) : CREDIT_RULES.minimumCumulativeGpa;
  const value = block?.gpa?.value ?? null;
  return {
    cumulative: value,
    gpaHours: block?.gpa?.hours ?? null,
    qualityPoints: block?.gpa?.points ?? null,
    requiredMinimum,
    meetsMinimum: value === null ? null : value + 1e-9 >= requiredMinimum,
  };
}

function subState(status: SubRequirementStatus): NUpathState {
  if (status === 'COMPLETE' || status === 'NOT_APPLICABLE') return 'SATISFIED';
  if (status === 'IN_PROGRESS') return 'IN_PROGRESS';
  return 'REMAINING';
}

function blockState(status: RequirementStatus): NUpathState {
  if (status === 'OK' || status === 'NA') return 'SATISFIED';
  if (status === 'IP') return 'IN_PROGRESS';
  return 'REMAINING';
}

const COUNTING = new Set(['COMPLETED', 'TRANSFER', 'IN_PROGRESS']);

export function buildNupathStatus(parsed: DarsParseOutput): NUpathStatusEntry[] {
  const byKey = new Map(parsed.courses.map((c) => [c.key, c]));
  const codesFor = (keys: string[]): string[] => [
    ...new Set(
      keys
        .map((k) => byKey.get(k))
        .filter((c): c is AuditCourse => c !== undefined && COUNTING.has(c.status))
        .map((c) => c.courseCode),
    ),
  ];
  return NUPATH_ORDER.map((code) => {
    const name = NUPATH_ATTRIBUTES[code].name;
    let best: { block: RequirementBlock; sub: SubRequirement } | null = null;
    for (const block of parsed.requirements) {
      for (const sub of block.subRequirements) {
        if (sub.nupathCode !== code) continue;
        if (!best || (best.block.category !== 'NUPATH' && block.category === 'NUPATH')) best = { block, sub };
      }
    }
    if (best) {
      return {
        code,
        name,
        status: subState(best.sub.status),
        satisfiedBy: codesFor(best.sub.courseKeys),
        needs: best.sub.needs,
        source: { requirementId: best.block.id, subRequirementId: best.sub.id, line: best.sub.sourceLine },
      };
    }
    const block = parsed.requirements.find(
      (b) => (b.category === 'NUPATH' || b.category === 'UNIVERSITY') && b.subRequirements.length === 0 && detectNupathCode(b.title, true) === code,
    );
    if (block) {
      return {
        code,
        name,
        status: blockState(block.status),
        satisfiedBy: codesFor(block.courseKeys),
        needs: block.needs,
        source: { requirementId: block.id, subRequirementId: null, line: block.sourceLine },
      };
    }
    return { code, name, status: 'NOT_FOUND' as const, satisfiedBy: [], needs: null, source: null };
  });
}

export interface BuildOptions {
  format: AuditSourceFormat;
  fileName?: string | null;
  isSample?: boolean;
  method?: ParseReport['method'];
}

export function buildAuditFromLines(lines: readonly string[], options: BuildOptions): ParsedDegreeAudit {
  const parsed = parseDarsLines(lines, { isSample: options.isSample });
  const credits = buildCreditSummary(parsed);
  const gpa = buildGpaSummary(parsed);
  const nupath = buildNupathStatus(parsed);
  const parseReport = reconcileAudit({
    parsed,
    credits,
    gpa,
    nupath,
    format: options.format,
    fileName: options.fileName ?? null,
    method: options.method ?? 'DETERMINISTIC',
  });
  return {
    schemaVersion: '1.0',
    header: parsed.header,
    credits,
    gpa,
    classStanding: standingForEarnedSh(credits.earned),
    nupath,
    requirements: parsed.requirements,
    courses: parsed.courses,
    parseReport,
  };
}

/** Parses audit text that is already in memory (pasted text, the bundled sample, tests). */
export function parseAuditText(text: string, options: Partial<BuildOptions> = {}): ParsedDegreeAudit {
  return buildAuditFromLines(normalizeLines(text), { ...options, format: options.format ?? 'TEXT' });
}

/** Full pipeline for an uploaded file. Returns the extracted lines too, for the optional AI-assisted retry. */
export async function parseDegreeAudit(input: RawAuditInput & { isSample?: boolean }): Promise<{ audit: ParsedDegreeAudit; lines: string[] }> {
  const extracted = await extractAuditText(input);
  const audit = buildAuditFromLines(extracted.lines, { format: extracted.format, fileName: input.fileName ?? null, isSample: input.isSample });
  return { audit, lines: extracted.lines };
}

const CONFIDENCE_RANK: Record<ParseReport['confidence'], number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

/** Orders two readings of the same audit: confidence first, then how many checks passed. */
/**
 * False when the file has no requirements and no courses at all (a résumé, a syllabus, a blank page),
 * so the app can say it can't help instead of showing an empty audit.
 */
export function looksLikeDegreeAudit(audit: ParsedDegreeAudit): boolean {
  return audit.requirements.length > 0 || audit.courses.length > 0;
}

export const NOT_AN_AUDIT_MESSAGE =
  "That file doesn't look like a Northeastern degree audit: no requirements or courses were found in it. Run your audit in Student Hub, save it as PDF or HTML, and upload that.";

export function confidenceRank(audit: ParsedDegreeAudit): number {
  const passed = audit.parseReport.checks.filter((c) => c.passed === true).length;
  return CONFIDENCE_RANK[audit.parseReport.confidence] * 100 + passed;
}
