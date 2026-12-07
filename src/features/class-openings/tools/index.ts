/**
 * Class openings tools for the advisor chat. Live seats come from Northeastern's class search
 * (Banner), with SearchNEU as the backup; only course codes leave the server.
 */
import { normalizeCourseCode } from '@/shared/academic/courses';
import { parseTerm } from '@/shared/academic/terms';
import { formatMeetings } from '@/shared/schedule/time';
import { toolFailure, type AdvisorTool } from '@/shared/tools/types';
import { bannerTermCode, classOpeningsService, defaultTerm } from '@/features/class-openings/service';
import type { LiveSection } from '@/features/class-openings/types';

const STATUS_TEXT = { OPEN: 'open', WAITLIST: 'full, waitlist open', FULL: 'full' } as const;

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
      "Live sections for up to 5 courses in one term from Northeastern's class search: CRN, days and times, campus, open seats and waitlist. Use it for any question about whether a course is offered, open, full or waitlisted, or when it meets. Quote checked_at, and tell the student to register in Student Hub.",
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
        note: 'Seats change minute to minute. Registration happens in Student Hub; this check does not hold a seat.',
      };
      const open = result.courses.filter((c) => c.open_sections > 0).map((c) => c.course);
      return { ok: true, result, summary: open.length ? `Open now: ${open.join(', ')}` : `No open seats in ${courses.join(', ')}`, escalations: [] };
    } catch (error) {
      return toolFailure(error instanceof Error ? error.message : 'Live class data is unavailable right now.');
    }
  },
};

export const classOpeningsTools: AdvisorTool[] = [checkClassOpenings];
