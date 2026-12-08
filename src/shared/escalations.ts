/**
 * Human-sign-off detection. Three sources: the student's message (keyword rules), the audit
 * itself (GPA, RT grades, a third concentration), and tool results (loads in a projected plan).
 * Flags are shown to the student as a callout no matter what the model writes.
 */
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { EscalationFlag, EscalationId } from '@/shared/types/chat';
import { prettyTitle } from '@/shared/format';

export const ESCALATION_INFO: Record<EscalationId, { title: string; contact: string }> = {
  OVERLOAD: { title: 'Course overload', contact: 'Your academic advisor (Student Financial Services sets overload tuition).' },
  REDUCED_LOAD: { title: 'Dropping below full-time', contact: 'Your academic advisor; the Petition to Reduce Load must be approved before the term starts.' },
  TRANSFER_CREDIT: { title: 'Transfer, AP, or outside credit', contact: 'Your college academic advisor (prior approval) and the Office of the University Registrar.' },
  ACADEMIC_STANDING: { title: 'Academic standing', contact: "Your academic advisor; appeals go to your college's Academic Standing Committee." },
  COOP: { title: 'Courses during co-op', contact: 'Your academic advisor and your co-op coordinator.' },
  INTERNATIONAL: { title: 'F-1 / J-1 enrollment rules', contact: 'An advisor at the Office of Global Services (OGS).' },
  PETITION_EXCEPTION: { title: 'Petition, substitution, or exception', contact: 'Your college academic advising office.' },
  GRADUATION_CLEARANCE: { title: 'Graduation clearance', contact: 'Your academic advisor; final clearance comes from your college and the Registrar.' },
  CHANGE_OF_MAJOR: {
    title: 'Change of major',
    contact: "An advisor in the major you'd move into (they confirm its change-of-major criteria or set up a transition term), plus your current academic advisor.",
  },
};

export function makeFlag(id: EscalationId, reason: string, source: EscalationFlag['source']): EscalationFlag {
  return { id, title: ESCALATION_INFO[id].title, reason, contact: ESCALATION_INFO[id].contact, source };
}

const MESSAGE_RULES: ReadonlyArray<{ id: EscalationId; pattern: RegExp; reason: string }> = [
  {
    id: 'OVERLOAD',
    pattern: /\boverload|\b(?:five|5|six|6)\s+(?:classes|courses)\b|\b(?:1[7-9]|2[0-4])\s*(?:credits?|sh|semester hours|credit hours)\b|more than (?:16|18)\s*(?:credits?|sh)/i,
    reason: "Taking more than your program's prescribed load needs your academic advisor's approval, and overload tuition may apply.",
  },
  {
    id: 'REDUCED_LOAD',
    pattern: /reduced (?:course )?load|drop below|part[- ]time|(?:fewer|less) than (?:12|twelve)|under 12\b|(?:only|just) (?:one|two|1|2) (?:classes|courses)|drop (?:a|one|my) (?:class|course)|withdraw from/i,
    reason: 'Dropping below 12 SH needs an approved Petition to Reduce Load before the term and can affect financial aid, housing, and visa status.',
  },
  {
    id: 'TRANSFER_CREDIT',
    pattern: /transfer credit|\btransfer\b|community college|another (?:school|university|college)|\bAP\b|\bIB\b|equivalen|study abroad credit|(?:class|course)(?:es)? (?:at|elsewhere|somewhere else)/i,
    reason: 'Transfer, AP/IB, and outside credit is evaluated by your college and the Registrar; courses taken elsewhere need prior approval.',
  },
  {
    id: 'ACADEMIC_STANDING',
    pattern: /probation|academic standing|good standing|dismiss|academic warning|gpa (?:is |went |dropped )?(?:below|under) 2/i,
    reason: 'Academic standing decisions and appeals are made by your college, not by the audit.',
  },
  {
    id: 'COOP',
    pattern: /(?:class|course|credit|\bsh\b|register|registration|enroll)[^.?!]{0,60}co-?op|co-?op[^.?!]{0,60}(?:class|course|credit|register|registration|enroll)/i,
    reason: 'More than 4 SH while on full-time co-op needs a petition approved by your advisor and co-op coordinator before the term starts.',
  },
  {
    id: 'INTERNATIONAL',
    pattern: /\b[FJ]-?1\b|student visa|\bvisa\b|international student|\bOGS\b|office of global services|\bI-20\b|SEVIS|\b(?:CPT|OPT)\b[^.?!]{0,40}(?:work|employment|authori[sz]ation|visa|apply)/i,
    reason: 'F-1/J-1 enrollment rules, including dropping below full-time, come from federal regulations; confirm with an OGS advisor before changing your load.',
  },
  {
    id: 'PETITION_EXCEPTION',
    pattern: /\bpetition|substitut|\bwaive|waiver|\bexception|count (?:this|it) (?:as|instead)/i,
    reason: 'Substitutions, waivers, and exceptions are decided by your college advising office; the audit changes only after approval.',
  },
  {
    id: 'GRADUATION_CLEARANCE',
    pattern: /apply (?:for|to) graduat|graduation application|clear(?:ed)? (?:to|for) graduat|commencement/i,
    reason: 'Final degree clearance comes from your college and the Registrar.',
  },
  {
    id: 'CHANGE_OF_MAJOR',
    pattern: /\b(?:change|changing|switch|switching)\s+(?:my\s+|our\s+|the\s+)?(?:majors?\b|programs?\b|degree\b(?!\s+audit))|\bmajor\s+(?:change|switch)\b|\b(?:new|different|another)\s+major\b(?!\s+electives?)|\bwhat[- ]if\s+audit\b|\bchange of major\b/i,
    reason: "Changing majors needs approval from the major you'd move into; what-if audits and this app only estimate how your courses would count.",
  },
];

export function scanMessageForEscalations(message: string, context: StudentContext): EscalationFlag[] {
  const flags = MESSAGE_RULES.filter((r) => r.pattern.test(message)).map((r) => makeFlag(r.id, r.reason, 'MESSAGE'));
  const aboutLoad = /\b(?:load|credits?|sh|full[- ]time|part[- ]time|classes|courses|semester|summer)\b/i.test(message) && /\b(?:drop|fewer|less|only|lighter|reduce|skip|off|part[- ]time)\b/i.test(message);
  if (context.internationalStudent && aboutLoad && !flags.some((f) => f.id === 'INTERNATIONAL')) {
    flags.push(makeFlag('INTERNATIONAL', 'You noted F-1/J-1 status and this question changes your enrollment load; OGS must approve a reduced load first.', 'MESSAGE'));
  }
  return flags;
}

export function auditEscalations(audit: ParsedDegreeAudit | null, context: StudentContext, opts: { firstTurn: boolean; message: string }): EscalationFlag[] {
  if (!audit) return [];
  const flags: EscalationFlag[] = [];
  const msg = opts.message;
  if (audit.gpa.meetsMinimum === false && audit.gpa.cumulative !== null) {
    flags.push(makeFlag('ACADEMIC_STANDING', `Your audit shows a cumulative GPA of ${audit.gpa.cumulative.toFixed(3)}, below the ${audit.gpa.requiredMinimum.toFixed(3)} minimum.`, 'AUDIT'));
  }
  const unmetGpa = audit.requirements.filter((b) => b.category === 'GPA' && b.status === 'NO');
  if (unmetGpa.length && audit.gpa.meetsMinimum !== false) {
    flags.push(makeFlag('ACADEMIC_STANDING', `${unmetGpa.map((b) => prettyTitle(b.title)).join(', ')} is not met on your audit.`, 'AUDIT'));
  }
  const pending = audit.courses.filter((c) => c.grade === 'RT');
  if (pending.length && (opts.firstTurn || /credit|transfer|graduat|hours|\bsh\b/i.test(msg))) {
    flags.push(makeFlag('TRANSFER_CREDIT', `${pending.map((c) => c.courseCode).join(', ')} show RT (awaiting a final transcript) and won't count until the Registrar receives it.`, 'AUDIT'));
  }
  if (audit.header.concentrations.length >= 3 && (opts.firstTurn || /concentration|graduat|finish|double|on track|plan/i.test(msg))) {
    const program = `${audit.header.degree ?? ''} ${audit.header.programCode ?? ''}`;
    const rule = /BSBA|BUSINESS ADMINISTRATION/i.test(program)
      ? 'the BSBA catalog requires one concentration and allows an optional second'
      : 'most programs allow at most two';
    flags.push(makeFlag('PETITION_EXCEPTION', `Your audit lists ${audit.header.concentrations.length} concentrations; ${rule}, so confirm the third with your advisor.`, 'AUDIT'));
  }
  void context;
  return flags;
}

export function mergeFlags(...lists: EscalationFlag[][]): EscalationFlag[] {
  const out: EscalationFlag[] = [];
  for (const list of lists) for (const f of list) if (!out.some((o) => o.id === f.id)) out.push(f);
  return out;
}
