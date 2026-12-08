/**
 * Can this student register for a section? Judged from Banner's own prerequisite and restriction
 * popups (banner/section-details.ts) against the audit's courses and the Husky Plan. Only used for
 * courses the catalog data couldn't check, so schedules don't suggest a class the student can't take.
 *
 * Pure: no network.
 */
import { evaluatePrereqs, parsePrereqExpression, statusFromScore, unmetRequirements, type PrereqRecord, type PrereqStatus } from '@/shared/catalog/prereq-expr';
import { restrictedFromStudent, type RestrictionStudent, type SectionDetails } from '@/features/class-openings/banner/section-details';

export interface SectionVerdict {
  /** NONE when Banner lists no prerequisites. */
  prerequisites: PrereqStatus | 'NONE';
  /** "ARCH 1110", in plain words, when prerequisites aren't met. */
  missing: string[];
  /** Why a major, college or class-standing restriction keeps the student out, or null. */
  restricted: string | null;
}

export function judgeSection(details: SectionDetails, records: readonly PrereqRecord[], targetSortKey: number | null, student: RestrictionStudent): SectionVerdict {
  const node = parsePrereqExpression(details.prerequisites);
  let prerequisites: SectionVerdict['prerequisites'] = 'NONE';
  let missing: string[] = [];
  if (node) {
    const evaluated = evaluatePrereqs(node, records, targetSortKey);
    prerequisites = statusFromScore(evaluated.score);
    if (prerequisites === 'NOT_SATISFIED') missing = unmetRequirements(evaluated);
  }
  return { prerequisites, missing, restricted: restrictedFromStudent(details.restrictions, student) };
}

/** "Needs ARCH 1110 first." */
export function missingText(missing: readonly string[]): string {
  return missing.length ? `Needs ${missing.slice(0, 2).join('; ')} first.` : "Its prerequisites aren't met.";
}
