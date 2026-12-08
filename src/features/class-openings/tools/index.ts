/**
 * Class openings tools for the advisor chat. Live seats come from Northeastern's class search
 * (Banner), with SearchNEU as the backup; only course codes leave the server.
 */
import { normalizeCourseCode } from '@/shared/academic/courses';
import { parseTerm } from '@/shared/academic/terms';
import { formatMeetings } from '@/shared/schedule/time';
import { toolFailure, type AdvisorTool } from '@/shared/tools/types';
import { bannerTermCode, classOpeningsService, defaultTerm } from '@/features/class-openings/service';
import type { LiveLookup, LiveSection } from '@/features/class-openings/types';
import type { ToolContext } from '@/shared/tools/tool-context';
import type { WebSource } from '@/shared/types/chat';

const STATUS_TEXT = { OPEN: 'open', WAITLIST: 'full, waitlist open', FULL: 'full' } as const;

const CLASS_SEARCH_URL = 'https://nubanner.neu.edu/StudentRegistrationSsb/ssb/classSearch/classSearch';
const SEARCHNEU_URL = 'https://searchneu.com';

/** YYYY-MM-DD in the server's time zone (an evening check in Boston is already the next day in UTC). */
const localDate = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Adds the class search as a numbered source for this turn, so the answer can cite it as [src:N]. */
function registerSource(ctx: ToolContext, lookup: LiveLookup, courses: string[]): number {
  const sources: WebSource[] = ctx.webSources ?? [];
  const banner = lookup.source === 'BANNER';
  const id = `class-search:${lookup.term}:${lookup.source}:${courses.join(',')}`;
  let source = sources.find((s) => s.id === id);
  if (!source) {
    source = {
      n: sources.length + 1,
      id,
      title: `${banner ? "Northeastern's class search" : 'SearchNEU'}: ${lookup.termLabel ?? lookup.term}`,
      url: banner ? CLASS_SEARCH_URL : SEARCHNEU_URL,
      section: courses.join(', '),
      site: banner ? 'nubanner.neu.edu' : 'searchneu.com',
      scraped: localDate(lookup.checkedAt),
    };
    sources.push(source);
  }
  return source.n;
}

function sectionLine(s: LiveSection): Record<string, unknown> {
  return {
    crn: s.crn,
    campus: s.campus,
    when: formatMeetings(s.meetings),
    where: s.meetings.find((m) => m.where)?.where ?? null,
    instructor: s.instructor,
    status: STATUS_TEXT[s.status],
    seats: `${Math.max(0, s.seatsOpen)} of ${s.capacity} open`,
    waitlist: s.waitCapacity ? `${s.waitTaken} of ${s.waitCapacity} taken` : 'no waitlist',
  };
}

const checkClassOpenings: AdvisorTool = {
  label: 'Checking live class openings',
  personal: false,
  definition: {
    name: 'check_class_openings',
    description:
      "Live sections for up to 5 courses in one term from Northeastern's class search: CRN, days and times, campus, open seats and waitlist. Use it for any question about whether a course is offered, open, full or waitlisted, or when it meets. Quote checked_at, cite the numbers with the src it returns in the form [src:N], and tell the student to register in Student Hub.",
    input_schema: {
      type: 'object',
      properties: {
        courses: { type: 'array', items: { type: 'string' }, description: 'Course codes, such as ["FINA 3301", "ECON 1116"].', maxItems: 5 },
        term: { type: 'string', description: 'Term such as "Spring 2027". Defaults to the student\'s planning term or the next term open for registration.' },
        campus: { type: 'string', description: 'Only list sections on this campus, such as "Boston". Leave empty for every campus.' },
      },
      required: ['courses'],
    },
  },
  async run(input, ctx) {
    const courses = (Array.isArray(input.courses) ? input.courses : [input.courses])
      .map((c) => normalizeCourseCode(typeof c === 'string' ? c : null))
      .filter((c): c is string => c !== null)
      .slice(0, 5);
    if (!courses.length) return toolFailure('Give at least one course code, such as FINA 3301.');
    const service = classOpeningsService();
    let term = bannerTermCode(parseTerm(typeof input.term === 'string' ? input.term : null));
    try {
      if (!term) term = defaultTerm(await service.terms(ctx.signal), ctx.context.planningTerm, ctx.now)?.code ?? null;
      if (!term) return toolFailure("Northeastern's class search didn't list any terms.");
      const lookup = await service.lookup(term, courses, { signal: ctx.signal });
      await service.addInstructors(term, lookup.courses.flatMap((c) => c.sections), ctx.signal);
      const campus = typeof input.campus === 'string' && input.campus.trim() ? input.campus.trim().toLowerCase() : null;
      const src = registerSource(ctx, lookup, courses);
      const result = {
        term: lookup.termLabel ?? term,
        checked_at: lookup.checkedAt,
        source: lookup.source === 'BANNER' ? "Northeastern's class search (live)" : 'SearchNEU (may be up to a day old)',
        ...(lookup.problem ? { problem: lookup.problem } : {}),
        courses: lookup.courses.map((c) => {
          const sections = c.sections.filter((s) => !campus || (s.campus ?? '').toLowerCase().includes(campus));
          return {
            course: c.course,
            title: c.title,
            offered: c.offered,
            open_sections: sections.filter((s) => s.status === 'OPEN').length,
            waitlist_only_sections: sections.filter((s) => s.status === 'WAITLIST').length,
            full_sections: sections.filter((s) => s.status === 'FULL').length,
            sections: sections.slice(0, 25).map(sectionLine),
          };
        }),
        src,
        note: "Seats change minute to minute. Registration happens in Student Hub; this check does not hold a seat. Say which campus each open section is on, and if a course is full on the student's campus but open elsewhere, say so.",
      };
      const open = result.courses.filter((c) => c.open_sections > 0).map((c) => c.course);
      return { ok: true, result, summary: open.length ? `Open now: ${open.join(', ')}` : `No open seats in ${courses.join(', ')}`, escalations: [] };
    } catch (error) {
      return toolFailure(error instanceof Error ? error.message : 'Live class data is unavailable right now.');
    }
  },
};

export const classOpeningsTools: AdvisorTool[] = [checkClassOpenings];
