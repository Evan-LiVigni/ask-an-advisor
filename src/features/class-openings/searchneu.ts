/**
 * SearchNEU (searchneu.com, run by Sandbox, Northeastern's student software group).
 *
 * Two jobs here:
 *   - the backup when Banner doesn't answer (SearchNEU scrapes Banner on its own schedule, so its
 *     seat numbers can lag)
 *   - instructor names, which Banner's public search leaves out
 *
 *   GET /api/catalog/courses?term=2027301&subject=FINA&courseNumber=3301   → the course (404 when not offered)
 *   GET /api/catalog/courses/<id>/sections                                  → its sections
 *
 * A SearchNEU term code is the Banner code plus the part of term ("1" for the whole term).
 */
import type { NUpathCode } from '@/shared/types/audit';
import type { MeetingTime, Weekday } from '@/shared/types/plan';
import { seatStatus, type CourseOfferings, type LiveSection } from '@/features/class-openings/types';

export const SEARCHNEU_BASE_URL = 'https://searchneu.com/api/catalog';

export interface SearchNeuOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
/** SearchNEU writes "NA" or "TBA" when no instructor is assigned yet. */
const realName = (v: string | null): string | null => (v && !/^(n\/?a|tba|staff)$/i.test(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number.parseInt(String(v ?? ''), 10) || 0);

const NUPATH_NAMES: Array<[RegExp, NUpathCode]> = [
  [/natural.*designed/i, 'ND'],
  [/creative/i, 'EI'],
  [/interpreting culture/i, 'IC'],
  [/formal.*quantitative/i, 'FQ'],
  [/societies/i, 'SI'],
  [/analyzing.*data/i, 'AD'],
  [/difference.*diversity/i, 'DD'],
  [/ethical/i, 'ER'],
  [/first.?year writing/i, 'WF'],
  [/advanced writing/i, 'WD'],
  [/writing.intensive/i, 'WI'],
  [/integrat/i, 'EX'],
  [/capstone/i, 'CE'],
];

function clock(v: unknown): number | null {
  const n = int(v);
  if (!n && v !== 0) return null;
  const h = Math.floor(n / 100);
  const m = n % 100;
  return h <= 23 && m <= 59 ? h * 60 + m : null;
}

function readMeeting(raw: unknown): MeetingTime {
  const m = obj(raw);
  const days = (Array.isArray(m.days) ? m.days : []).map(int).filter((d): d is Weekday => d >= 0 && d <= 6);
  const start = clock(m.startTime);
  const end = clock(m.endTime);
  const room = obj(m.room);
  const building = str(obj(room.building).name);
  const timed = start !== null && end !== null && end > start && days.length > 0;
  return {
    days: timed ? [...new Set(days)].sort((a, b) => a - b) : [],
    start: timed ? start : null,
    end: timed ? end : null,
    where: building ? (str(room.number) ? `${building} ${str(room.number)}` : building) : null,
  };
}

export function parseSearchNeuCourse(course: unknown, sections: unknown, term: string): CourseOfferings {
  const c = obj(course);
  const code = `${str(c.subjectCode) ?? ''} ${str(c.courseNumber) ?? ''}`.trim().toUpperCase();
  const title = str(c.name);
  const credits = int(c.minCredits) || null;
  const nupathNames = Array.isArray(c.nupathNames) ? c.nupathNames.map((n) => String(n)) : Array.isArray(c.nupaths) ? c.nupaths.map((n) => String(n)) : [];
  const nupath = [...new Set(nupathNames.flatMap((n) => NUPATH_NAMES.filter(([re]) => re.test(n)).map(([, code]) => code)))];
  const list: LiveSection[] = (Array.isArray(sections) ? sections : []).flatMap((raw) => {
    const s = obj(raw);
    const crn = str(s.crn);
    if (!crn) return [];
    const capacity = int(s.seatCapacity);
    const seatsOpen = int(s.seatRemaining);
    const waitCapacity = int(s.waitlistCapacity);
    const waitOpen = int(s.waitlistRemaining);
    const meetings = (Array.isArray(s.meetingTimes) ? s.meetingTimes : []).map(readMeeting);
    return [{
      term,
      course: code,
      title: title ?? code,
      crn,
      sectionNumber: null,
      campus: str(s.campus),
      method: /online/i.test(str(s.campus) ?? '') ? 'Online' : null,
      scheduleType: str(s.classType),
      credits,
      capacity,
      enrolled: capacity ? capacity - seatsOpen : null,
      seatsOpen,
      waitCapacity,
      waitTaken: Math.max(0, waitCapacity - waitOpen),
      waitOpen,
      status: seatStatus(seatsOpen, waitOpen),
      meetings: meetings.length ? meetings : [{ days: [], start: null, end: null, where: null }],
      instructor: realName(str(s.faculty)),
      nupath,
    }];
  });
  return { course: code, title, offered: list.length > 0, sections: list };
}

export class SearchNeuError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchNeuError';
  }
}

async function getJson(url: string, opts: SearchNeuOptions): Promise<{ status: number; body: unknown }> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 12_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(url, { headers: { Accept: 'application/json', 'User-Agent': 'AskAnAdvisor/1.0 (Northeastern student prototype)' }, signal });
  } catch (error) {
    throw new SearchNeuError(timeout.aborted ? 'SearchNEU took too long to answer.' : `SearchNEU couldn't be reached (${error instanceof Error ? error.message : String(error)}).`);
  }
  if (res.status === 404) return { status: 404, body: null };
  if (!res.ok) throw new SearchNeuError(`SearchNEU answered with HTTP ${res.status}.`);
  try {
    return { status: res.status, body: (await res.json()) as unknown };
  } catch {
    throw new SearchNeuError('SearchNEU sent back something that was not data.');
  }
}

/** One course's sections for a Banner term code. `offered: false` when SearchNEU has no such course that term. */
export async function fetchSearchNeuCourse(termCode: string, course: string, opts: SearchNeuOptions = {}): Promise<CourseOfferings> {
  const base = (opts.baseUrl ?? (process.env.SEARCHNEU_URL?.trim() || SEARCHNEU_BASE_URL)).replace(/\/$/, '');
  const [subject, number] = course.split(' ');
  const term = `${termCode}1`;
  const found = await getJson(`${base}/courses?${new URLSearchParams({ term, subject, courseNumber: number })}`, opts);
  const c = Array.isArray(found.body) ? found.body[0] : found.body;
  const id = str(obj(c).id);
  if (found.status === 404 || !id) return { course, title: null, offered: false, sections: [] };
  const sections = await getJson(`${base}/courses/${encodeURIComponent(id)}/sections`, opts);
  const parsed = parseSearchNeuCourse(c, sections.body, termCode);
  return { ...parsed, course };
}
