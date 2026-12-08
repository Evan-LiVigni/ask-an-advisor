/**
 * What a likely transfer would mean for this student's degree audit: is it a duplicate of something
 * they already have, which open requirement could it fill, which open NUpath attributes does it
 * carry (within the five-attribute transfer limit), and how much transfer room is left.
 * Pure functions over the parsed audit; DARS still decides where a course finally applies.
 */
import type { NUpathCode, ParsedDegreeAudit } from '@/shared/types/audit';
import { patternMatches } from '@/shared/academic/patterns';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import { prettyTitle } from '@/shared/format';
import { NUPATH_ATTRIBUTES } from '@/shared/policy/nu-curriculum';
import { collectOpenItems } from '@/features/degree-audit/tools/records';
import { TRANSFER_LIMITS } from '@/features/transfer-credit/rules';
import { schoolKind } from '@/features/transfer-credit/schools';

const CAPPED: readonly NUpathCode[] = ['ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER'];

export interface AuditImpact {
  already_on_audit: Array<{ course: string; status: string; grade: string | null; term: string | null; applied_to: string[] }>;
  could_fill: Array<{ id: string; requirement: string; item: string; cite: string }>;
  nupath: {
    carries: NUpathCode[];
    fills_open: NUpathCode[];
    already_satisfied: NUpathCode[];
    /** Attributes transfer credit can never meet (WD, WI, CE, EX). */
    not_by_transfer: NUpathCode[];
    transfer_attributes_used: NUpathCode[];
    transfer_attribute_room: number;
  };
  credits: {
    transfer_sh_on_audit: number;
    room_before_80_sh_cap: number;
    northeastern_sh_still_required: number;
    semester_hours_for_this: number | null;
    neu_course_hours: number | null;
  };
  notes: string[];
}

export interface ImpactInput {
  audit: ParsedDegreeAudit;
  catalog: CourseCatalog;
  neuCodes: string[];
  nupath: NUpathCode[];
  electiveOnly: boolean;
  semesterHours: number | null;
  schoolName: string;
}

export function auditImpact(input: ImpactInput): AuditImpact {
  const { audit, neuCodes } = input;
  const notes: string[] = [];

  const already = audit.courses
    .filter((c) => neuCodes.includes(c.courseCode) && (c.countsTowardEarned || c.countsTowardInProgress))
    .map((c) => ({ course: c.courseCode, status: c.status, grade: c.grade, term: c.term?.label ?? null, applied_to: c.appliedTo }));
  const haveCodes = new Set(already.map((a) => a.course));
  const newCodes = neuCodes.filter((code) => !haveCodes.has(code));
  if (already.length) {
    const have = already.map((a) => `${a.course} (${a.status === 'TRANSFER' ? 'transfer credit' : a.status === 'IN_PROGRESS' ? 'in progress' : `grade ${a.grade ?? '—'}`})`).join(', ');
    notes.push(
      newCodes.length
        ? `You already have ${have}, so that part wouldn't count again and the Registrar may not award it twice. ${newCodes.join(' and ')} would be new credit.`
        : `You already have ${have}, so a second equivalent wouldn't count toward that requirement again; at most it would add elective hours, and the Registrar may not award duplicate credit.`,
    );
  }

  const transferOk = input.nupath.filter((code) => NUPATH_ATTRIBUTES[code]?.transferEligible !== false);
  const notByTransfer = input.nupath.filter((code) => NUPATH_ATTRIBUTES[code]?.transferEligible === false);
  const could: AuditImpact['could_fill'] = [];
  if (newCodes.length) {
    for (const item of collectOpenItems(audit.requirements)) {
      const hit = newCodes.some((code) => {
        if (item.notFrom.some((p) => patternMatches(p, code, transferOk) === true)) return false;
        return item.selectFrom.some((p) => patternMatches(p, code, transferOk) === true);
      });
      if (hit) could.push({ id: item.id, requirement: prettyTitle(item.blockTitle), item: prettyTitle(item.label), cite: `[§${item.id}]` });
    }
  }

  const status = new Map(audit.nupath.map((n) => [n.code, n.status]));
  const usedByTransfer = [...new Set(audit.courses.filter((c) => c.isTransfer && c.countsTowardEarned).flatMap((c) => c.nupath).filter((code) => CAPPED.includes(code)))];
  const room = Math.max(0, TRANSFER_LIMITS.nupathTransferMax - usedByTransfer.length);
  const fills = transferOk.filter((code) => status.get(code) === 'REMAINING' || status.get(code) === 'NOT_FOUND');
  const fillsWithinLimit = fills.filter((code) => !CAPPED.includes(code) || usedByTransfer.includes(code) || room > 0);
  if (fills.length && fillsWithinLimit.length < fills.length) {
    notes.push(`Your audit already uses transfer or test credit for ${usedByTransfer.length} of the 5 NUpath attributes (1–8) that outside credit can meet, so ${fills.filter((c) => !fillsWithinLimit.includes(c)).join(', ')} may not count [N1].`);
  }
  if (notByTransfer.length) notes.push(`${notByTransfer.join(', ')} can't be met with transfer credit even though the Northeastern course carries it [N1].`);
  if (input.electiveOnly && !already.length) notes.push('Elective credit adds to your total semester hours (general electives) but usually not to a specific requirement.');

  const transferSh = audit.credits.transferEarned;
  const neuStill = Math.max(0, TRANSFER_LIMITS.minimumNortheasternSh - audit.credits.northeasternEarned - audit.credits.inProgress);
  const roomCap = Math.max(0, TRANSFER_LIMITS.maxShTotal - transferSh);
  if (input.semesterHours !== null && input.semesterHours > roomCap) notes.push(`Your audit shows ${transferSh} transfer SH; Northeastern accepts at most 80 SH of outside credit [T2].`);
  if (schoolKind(input.schoolName) === 'TWO_YEAR') notes.push('Credit from two-year schools is capped at 60 SH in total [T2].');
  if (neuStill > 0) notes.push(`Transfer credit doesn't reduce the ${TRANSFER_LIMITS.minimumNortheasternSh} SH you must earn at Northeastern; your audit implies ${neuStill} more Northeastern SH are still needed for that rule [R1].`);

  const neuHours = neuCodes.map((c) => input.catalog.get(c)?.hoursMin ?? null).find((h) => h !== null) ?? null;
  if (input.semesterHours !== null && neuHours !== null && input.semesterHours < neuHours && !already.length) {
    notes.push(`You'd receive ${input.semesterHours} SH, not the ${neuHours} SH the Northeastern course carries: the requirement can still be met, but your total hours grow by only ${input.semesterHours} [T6].`);
  }

  return {
    already_on_audit: already,
    could_fill: could,
    nupath: {
      carries: input.nupath,
      fills_open: fillsWithinLimit,
      already_satisfied: transferOk.filter((code) => status.get(code) === 'SATISFIED' || status.get(code) === 'IN_PROGRESS'),
      not_by_transfer: notByTransfer,
      transfer_attributes_used: usedByTransfer,
      transfer_attribute_room: room,
    },
    credits: {
      transfer_sh_on_audit: transferSh,
      room_before_80_sh_cap: roomCap,
      northeastern_sh_still_required: neuStill,
      semester_hours_for_this: input.semesterHours,
      neu_course_hours: neuHours,
    },
    notes,
  };
}
