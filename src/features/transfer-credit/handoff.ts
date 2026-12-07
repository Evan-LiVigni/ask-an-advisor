/**
 * The hand-off to a person. When the tool can't give a confident answer (the course hasn't been
 * reviewed, the rows conflict, the school isn't listed, the database couldn't be reached), it drafts
 * an email the student can send their academic advisor: the scenario, what the database shows, why
 * it's unclear, and the questions to answer. The student reviews and sends it themselves; nothing is
 * sent automatically. Pure function so the chat's future advisor hand-off (item 5) can reuse it.
 */
import type { CourseClaim, CourseVerdict, Situation } from '@/features/transfer-credit/rules';

export interface HandoffCourse {
  claim: CourseClaim;
  verdict: CourseVerdict;
}

export interface HandoffInput {
  situation: Situation;
  schoolName: string;
  courses: HandoffCourse[];
  /** Date the database was read for these courses (YYYY-MM-DD). */
  checkedOn: string | null;
  /** The student's own questions from the chat, newest last (the Transfer tab adds these). */
  chatQuestions?: string[];
}

export interface AdvisorHandoff {
  subject: string;
  body: string;
}

const SCENARIO: Record<Situation, (school: string) => string> = {
  PLANNING: (s) => `I'm planning to take a course at ${s} and want to make sure it will transfer back to Northeastern before I register.`,
  COMPLETED: (s) => `I took a course at ${s} and want to know how it will transfer to Northeastern.`,
  INCOMING: (s) => `I'm transferring credit I earned at ${s} and want to know how it will count at Northeastern.`,
  EXAM: (s) => `I'd like to know how my ${s} exam results will count at Northeastern.`,
};

function describeClaim(c: CourseClaim, title: string | null): string {
  const parts = [c.course + (title ? ` (${title})` : '')];
  if (c.score !== null && c.score !== undefined) parts.push(`score ${c.score}${c.level ? ` ${c.level}` : ''}`);
  if (c.grade) parts.push(`grade ${c.grade}`);
  if (c.credits) parts.push(`${c.credits} ${c.creditSystem === 'QUARTER' ? 'quarter' : 'semester'} credits`);
  if (c.term) parts.push(c.term);
  return parts.join(', ');
}

function databaseLine(v: CourseVerdict): string {
  if (v.verdict === 'SCHOOL_NOT_FOUND') return 'The school is not listed in the Transfer Equivalency Database.';
  if (v.verdict === 'NOT_YET_REVIEWED') return 'Not listed in the Transfer Equivalency Database (not yet reviewed).';
  if (v.verdict === 'COULD_NOT_CHECK') return "I couldn't reach the Transfer Equivalency Database to check.";
  if (v.equivalent) {
    const neu = v.equivalent.neu.map((n) => (n.title ? `${n.course} ${n.title}` : n.course)).join(' and ');
    return `Listed as ${v.equivalent.transfer_side} → ${neu} (effective ${v.equivalent.effective}).`;
  }
  if (v.alternatives.length) return `Listed only as: ${v.alternatives.map((a) => `${a.transfer_side} → ${a.neu.map((n) => n.course).join(' and ')} (${a.effective})`).join('; ')}.`;
  return 'Listed, but the entry is unclear.';
}

export function buildAdvisorHandoff(input: HandoffInput): AdvisorHandoff {
  const unclear = input.courses.filter((c) => c.verdict.needs_person);
  const focus = unclear.length ? unclear : input.courses;
  const codes = focus.map((c) => c.claim.course).join(', ');
  const subject = `Transfer credit question: ${codes} at ${input.schoolName}`.slice(0, 140);

  const lines: string[] = ['Hi,', '', SCENARIO[input.situation](input.schoolName), ''];
  lines.push(`What the Transfer Equivalency Database shows${input.checkedOn ? ` (checked ${input.checkedOn})` : ''}:`);
  for (const c of focus) {
    lines.push(`- ${describeClaim(c.claim, c.verdict.title)}`);
    lines.push(`  ${databaseLine(c.verdict)}`);
    const why = c.verdict.reasons.filter((r) => !/prior, documented approval/.test(r)).slice(0, 2);
    for (const r of why) lines.push(`  ${r.replace(/\s*\[[A-Z]\d+\]/g, '')}`);
  }

  const questions: string[] = [];
  if (focus.some((c) => c.verdict.verdict === 'NOT_YET_REVIEWED' || c.verdict.verdict === 'SCHOOL_NOT_FOUND')) {
    questions.push('Could the course be reviewed by the department? I can send the full syllabus.');
  }
  if (input.situation === 'PLANNING' || input.situation === 'COMPLETED') {
    questions.push(input.situation === 'PLANNING' ? 'Can you give me prior approval to take it, and is there a form I should fill out?' : 'Is it too late to get approval, and what should I submit now?');
  }
  if (focus.some((c) => c.verdict.equivalent || c.verdict.alternatives.length)) questions.push('Which Northeastern course will it count as, and will it fill a requirement on my degree audit or only elective credit?');
  if (input.situation === 'INCOMING' || input.situation === 'EXAM') questions.push('Is there anything else I need to send (official transcript or score report) and by when?');
  lines.push('', 'My questions:', ...questions.map((q, i) => `${i + 1}. ${q}`));

  const asked = (input.chatQuestions ?? []).map((q) => q.trim()).filter(Boolean).slice(-4);
  if (asked.length) lines.push('', 'What I asked while checking:', ...asked.map((q) => `- "${q.length > 220 ? `${q.slice(0, 217)}...` : q}"`));

  lines.push('', 'I checked this with Ask an Advisor, an unofficial student planning tool, so I know the final decision is yours and the Registrar’s.', '', 'Thank you,', '[Your name]');
  return { subject, body: lines.join('\n') };
}
