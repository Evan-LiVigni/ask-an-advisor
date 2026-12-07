/**
 * Transfer credit tools (item 2). The chat picks up everything in this list automatically.
 *
 * check_transfer_credit     Will this course (or AP/IB exam) transfer, as what, and what would it do for my audit?
 * find_transfer_equivalents Reverse search, only across schools the student names: "Does Baruch have something for ACCT 1201?"
 *
 * Both read Northeastern's Transfer Equivalency Database (saved copy first, live site second) and
 * register it as a [src:N] source, so the answer links to it and grounding.ts checks the citation.
 * Every answer keeps the TRANSFER_CREDIT flag: only the Registrar decides transfer credit.
 */
import type { NUpathCode } from '@/shared/types/audit';
import type { WebSource } from '@/shared/types/chat';
import type { ToolContext } from '@/shared/tools/tool-context';
import { toolFailure as fail, type AdvisorTool } from '@/shared/tools/types';
import { makeFlag } from '@/shared/escalations';
import { TRANSFER_DB_URL } from '@/features/transfer-credit/database/client';
import { serverLookupOptions } from '@/features/transfer-credit/database/lookup';
import { checkTransferCredit, type CheckResult } from '@/features/transfer-credit/service';
import { findTransferEquivalents } from '@/features/transfer-credit/reverse';
import { SCHOOL_GROUPS } from '@/features/transfer-credit/schools';
import type { CourseClaim, Situation, Verdict } from '@/features/transfer-credit/rules';

const SITUATIONS: Record<string, Situation> = { planning: 'PLANNING', completed: 'COMPLETED', incoming: 'INCOMING', exam: 'EXAM' };

const VERDICT_WORDS: Record<Verdict, string> = {
  LIKELY_TRANSFERS: 'likely transfers',
  LIKELY_ELECTIVE_ONLY: 'likely elective credit',
  DOES_NOT_TRANSFER: "doesn't transfer",
  NOT_ELIGIBLE: 'not eligible',
  NOT_YET_REVIEWED: 'not reviewed yet',
  NEEDS_REVIEW: 'needs Registrar review',
  SCHOOL_NOT_FOUND: 'school not listed',
  COULD_NOT_CHECK: "couldn't check",
  NEED_MORE_DETAIL: 'which course?',
};

const transferFlag = () =>
  makeFlag('TRANSFER_CREDIT', 'Only the Registrar decides transfer credit, and courses taken elsewhere after you start at Northeastern need prior approval from your college academic advisor.', 'TOOL');

const str = (v: unknown, max = 120): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

function readClaims(input: Record<string, unknown>): CourseClaim[] {
  const raw = Array.isArray(input.courses) ? input.courses : input.course ? [{ course: input.course, grade: input.grade, term: input.term, credits: input.credits, score: input.score }] : [];
  const out: CourseClaim[] = [];
  for (const c of raw.slice(0, 6)) {
    if (!c || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    const course = str(o.course, 60);
    if (!course) continue;
    const level = str(o.level, 4)?.toUpperCase();
    out.push({
      course,
      grade: str(o.grade, 4),
      term: str(o.term, 40),
      credits: num(o.credits),
      creditSystem: str(o.credit_system, 10)?.toLowerCase() === 'quarter' ? 'QUARTER' : 'SEMESTER',
      score: num(o.score),
      level: level === 'HL' || level === 'SL' ? level : null,
    });
  }
  return out;
}

/** Adds the database as a numbered source for this turn, so the answer can cite it as [src:N]. */
function registerSource(ctx: ToolContext, schoolName: string, schoolCode: string, checkedOn: string | null, section: string): number {
  const sources: WebSource[] = ctx.webSources ?? [];
  const id = `transfer-db:${schoolCode}:${checkedOn ?? 'unknown'}`;
  let source = sources.find((s) => s.id === id);
  if (!source) {
    source = {
      n: sources.length + 1,
      id,
      title: `NEU Transfer Equivalency Database: ${schoolName}`,
      url: TRANSFER_DB_URL,
      section,
      site: 'ugadmissions.northeastern.edu',
      scraped: checkedOn ?? '',
    };
    sources.push(source);
  }
  return source.n;
}

function summarize(result: CheckResult): string {
  if (result.school_candidates.length) return `Which school? ${result.school_candidates.length} close matches`;
  if (!result.results.length) return 'No courses to check';
  return result.results
    .map((r) => `${r.listed_as ?? r.course}${r.equivalent?.neu[0]?.course ? ` → ${r.equivalent.neu[0].course}` : ''}: ${VERDICT_WORDS[r.verdict]}`)
    .join('; ')
    .slice(0, 80);
}

export const transferCreditTools: AdvisorTool[] = [
  {
    label: 'Checking the transfer database',
    personal: false,
    definition: {
      name: 'check_transfer_credit',
      description:
        "Checks Northeastern's Transfer Equivalency Database for how a course at another school, or an AP/IB/other exam, transfers to Northeastern, and applies the published transfer rules (C or better, pass/fail doesn't transfer, AP 4-5, IB Higher Level 5+, course age limits, credit caps, prior approval). With a degree audit attached it also says whether the student already has the equivalent, which open requirement or NUpath attribute it could fill, and how many transfer SH are left. Use it for any question about taking a class elsewhere (summer, community college, near home), credit already earned before Northeastern, AP/IB scores, or study abroad courses. Ask for the grade (or score), the term and the credits when the student hasn't said them and they matter. List courses taken together (for example ACC101 and ACC102) in one call, because some equivalencies need both.",
      input_schema: {
        type: 'object',
        properties: {
          school: { type: 'string', description: 'The other school as the student named it ("Bunker Hill Community College", "Baruch", "BMCC"), or the exam: "AP" or "IB".' },
          courses: {
            type: 'array',
            minItems: 1,
            maxItems: 6,
            items: {
              type: 'object',
              properties: {
                course: { type: 'string', description: 'Course code at that school ("ECO 201", "ACC 2101") or the exam name ("Calculus AB", "Biology").' },
                grade: { type: 'string', description: 'Letter grade earned, or P for pass/fail. Omit if not taken yet.' },
                term: { type: 'string', description: 'When it was or will be taken, e.g. "Summer 1 2027" or "Fall 2019".' },
                credits: { type: 'number', description: 'Credits the other school gives the course.' },
                credit_system: { type: 'string', enum: ['semester', 'quarter'], description: 'Default semester.' },
                score: { type: 'number', description: 'Exam score (AP 1-5, IB 1-7).' },
                level: { type: 'string', enum: ['HL', 'SL'], description: 'IB level.' },
              },
              required: ['course'],
              additionalProperties: false,
            },
          },
          situation: {
            type: 'string',
            enum: ['planning', 'completed', 'incoming', 'exam'],
            description: 'planning = a current student who will take it; completed = a current student who already took it; incoming = credit earned before coming to Northeastern; exam = AP/IB/other exams.',
          },
        },
        required: ['school', 'courses'],
        additionalProperties: false,
      },
    },
    async run(input, ctx) {
      const school = str(input.school, 120);
      if (!school) return fail('school is required.');
      const courses = readClaims(input);
      if (!courses.length) return fail('Name at least one course (or exam).');
      const situation = SITUATIONS[str(input.situation, 20)?.toLowerCase() ?? ''] ?? null;
      const result = await checkTransferCredit({ school, courses, situation }, { audit: ctx.audit, catalog: ctx.catalog, lookup: serverLookupOptions({ now: ctx.now, signal: ctx.signal }) });

      if (result.school_candidates.length) {
        return {
          ok: true,
          result: { school_asked: school, school_candidates: result.school_candidates.map((s) => s.name), note: 'Several schools match. Ask the student which one they mean, then call check_transfer_credit again with that exact name.' },
          summary: summarize(result),
          escalations: [transferFlag()],
        };
      }
      const src = result.school ? registerSource(ctx, result.school.name, result.school.code, result.source.checked_on, courses.map((c) => c.course).join(', ')) : null;
      return {
        ok: true,
        result: {
          school: result.school?.name ?? school,
          situation: result.situation.toLowerCase(),
          results: result.results.map((r) => ({
            course: r.course,
            listed_as: r.listed_as,
            title: r.title,
            verdict: r.verdict,
            confidence: r.confidence,
            equivalent: r.equivalent,
            alternatives: r.alternatives,
            reasons: r.reasons,
            credits: r.credits,
            ...(r.impact ? { audit_impact: r.impact } : {}),
            ...(r.course_candidates ? { course_candidates: r.course_candidates } : {}),
            needs_person: r.needs_person,
          })),
          source: { ...result.source, src },
          ...(result.problem ? { problem: result.problem.message } : {}),
          rules: result.rules.map((r) => ({ id: r.id, rule: r.text, source: r.source_title })),
          ...(result.advisor_handoff ? { advisor_handoff: result.advisor_handoff } : {}),
          note: [
            src ? `Cite the database as [src:${src}] after the facts you take from it, and give the date it was checked (source.checked_on).` : '',
            'Say "likely" or "on file as", never "approved" or "guaranteed": the Registrar decides. Name rules in plain words (for example "the C-or-better rule"), not by their IDs.',
            'For NEED_MORE_DETAIL, ask which listed course they mean (course_candidates). If a grade, score, level or term is missing and a reason asks for it, ask for it.',
            'When needs_person is true, say plainly that their academic advisor needs to weigh in, list the questions to bring, and offer the drafted email in advisor_handoff (show it in a quote block if they want it).',
            'Every course code in your answer must come from this result or the audit.',
          ]
            .filter(Boolean)
            .join(' '),
        },
        summary: summarize(result),
        escalations: [transferFlag()],
      };
    },
  },
  {
    label: 'Searching schools for an equivalent',
    personal: false,
    definition: {
      name: 'find_transfer_equivalents',
      description:
        "Reverse search of Northeastern's Transfer Equivalency Database, but only across the schools the student names (up to 5) or one small group (" +
        Object.entries(SCHOOL_GROUPS)
          .map(([k, g]) => `${k}: ${g.label}`)
          .join('; ') +
        "). Finds courses there that transfer as a given Northeastern course, carry an open NUpath attribute, or fit an open requirement on the student's audit. Use it only when the student asks where they could take something or whether a named school has an equivalent. If they haven't named schools, ask which ones (for example near home) instead of guessing. Returns at most 5 matches, best first.",
      input_schema: {
        type: 'object',
        properties: {
          schools: { type: 'array', maxItems: 5, items: { type: 'string' }, description: 'School names the student gave.' },
          group: { type: 'string', enum: Object.keys(SCHOOL_GROUPS), description: 'Instead of schools: one named group.' },
          neu_course: { type: 'string', description: 'Northeastern course to find an equivalent for, e.g. "ACCT 1201".' },
          nupath: { type: 'string', description: 'Or a NUpath code to fill, e.g. "DD".' },
          requirement_id: { type: 'string', description: 'Or an open requirement ID from the audit, e.g. "R09.3".' },
          limit: { type: 'integer', minimum: 1, maximum: 10, description: 'Matches to return (default 5).' },
        },
        additionalProperties: false,
      },
    },
    async run(input, ctx) {
      const schools = Array.isArray(input.schools) ? input.schools.map((s) => str(s, 120)).filter((s): s is string => Boolean(s)) : [];
      const result = await findTransferEquivalents(
        {
          schools,
          group: str(input.group, 60),
          neuCourse: str(input.neu_course, 20),
          nupath: str(input.nupath, 4) as NUpathCode | null,
          requirementId: str(input.requirement_id, 12),
          limit: num(input.limit) ?? 5,
        },
        { audit: ctx.audit, catalog: ctx.catalog, lookup: serverLookupOptions({ now: ctx.now, signal: ctx.signal, budget: { remaining: 16 } }) },
      );
      if (!result.ok) {
        const ask = result.error === 'No schools named.' ? ' Ask the student which schools (or which group) to search instead of guessing.' : '';
        return { ok: false, result: { error: result.error, note: `${result.note}${ask}` }, summary: result.error ?? 'Search not run', escalations: [] };
      }
      const srcBySchool = new Map<string, number>();
      for (const s of result.searched) srcBySchool.set(s.code, registerSource(ctx, s.school, s.code, s.checked_on, result.looking_for ?? ''));
      return {
        ok: true,
        result: {
          looking_for: result.looking_for,
          matches: result.matches.map((m) => ({ ...m, src: srcBySchool.get(m.school_code) ?? null })),
          more_available: result.more_available,
          searched: result.searched.map((s) => ({ ...s, src: srcBySchool.get(s.code) ?? null })),
          ...(result.unresolved.length ? { unresolved: result.unresolved } : {}),
          ...(result.problem ? { problem: result.problem.message } : {}),
          note: `${result.note} Cite each school's database entry as [src:N] using these numbers. Present at most these matches and don't add schools that weren't searched. If the student picks one, run check_transfer_credit on it for the full verdict. For a partial search, mention they can save the whole school from the Transfer tab (or npm run import:transfer).`,
        },
        summary: `${result.matches.length} match${result.matches.length === 1 ? '' : 'es'} for ${result.looking_for}`.slice(0, 80),
        escalations: [transferFlag()],
      };
    },
  },
];
