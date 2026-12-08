/**
 * Reads Northeastern Banner's public class-search JSON ("Browse Classes" in Student Hub).
 * The field names are Banner 9's; see https://jennydaman.gitlab.io/nubanned for an unofficial map.
 */
import { parseTerm } from '@/shared/academic/terms';
import { parseClock } from '@/shared/schedule/time';
import type { NUpathCode } from '@/shared/types/audit';
import type { MeetingTime, Weekday } from '@/shared/types/plan';
import { seatStatus, type ClassTerm, type LiveSection } from '@/features/class-openings/types';

/** Banner section attributes that carry NUpath. NCW2 and NCW3 are both the advanced writing (WD) attribute. */
export const NUPATH_BY_BANNER_ATTRIBUTE: Record<string, NUpathCode> = {
  NCND: 'ND',
  NCEI: 'EI',
  NCIC: 'IC',
  NCFQ: 'FQ',
  NCSI: 'SI',
  NCAD: 'AD',
  NCDD: 'DD',
  NCER: 'ER',
  NCW1: 'WF',
  NCW2: 'WD',
  NCW3: 'WD',
  NCWI: 'WI',
  NCEX: 'EX',
  NCCE: 'CE',
};

export const BANNER_ATTRIBUTE_BY_NUPATH: Partial<Record<NUpathCode, string>> = {
  ND: 'NCND',
  EI: 'NCEI',
  IC: 'NCIC',
  FQ: 'NCFQ',
  SI: 'NCSI',
  AD: 'NCAD',
  DD: 'NCDD',
  ER: 'NCER',
  WF: 'NCW1',
  WD: 'NCW3',
  WI: 'NCWI',
  EX: 'NCEX',
  CE: 'NCCE',
};

/** Banner campus codes for the campuses students pick from. */
export const BANNER_CAMPUS_CODE: Record<string, string> = {
  Boston: 'BOS',
  Online: 'VTL',
  'New York, NY': 'NYC',
  'Oakland, CA': 'OAK',
  London: 'LDN',
  'Arlington, VA': 'ARL',
  'Charlotte, NC': 'CHL',
  'Miami, FL': 'MIA',
  'Portland, Maine': 'PTL',
  'San Francisco, CA': 'SFR',
  'Seattle, WA': 'SEA',
  'Silicon Valley, CA': 'SJO',
  'Toronto, Canada': 'TOR',
  'Vancouver, Canada': 'VAN',
  Burlington: 'BRL',
  Nahant: 'NAH',
};

const NAMED_ENTITIES: Record<string, string> = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ', mdash: '\u2014', ndash: '\u2013', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', hellip: '\u2026' };

/** Banner titles arrive HTML-escaped ("Senior Design Project&mdash;Structural"). */
export const decodeEntities = (s: string): string =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();

const DAY_FIELDS: Array<[string, Weekday]> = [
  ['sunday', 0],
  ['monday', 1],
  ['tuesday', 2],
  ['wednesday', 3],
  ['thursday', 4],
  ['friday', 5],
  ['saturday', 6],
];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const int = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function readMeeting(raw: unknown): MeetingTime | null {
  const t = obj(obj(raw).meetingTime);
  const type = `${str(t.meetingType) ?? ''} ${str(t.meetingTypeDescription) ?? ''}`;
  if (/exam/i.test(type)) return null; // final-exam rows aren't weekly classes
  const days = DAY_FIELDS.filter(([field]) => t[field] === true).map(([, d]) => d);
  const start = parseClock(str(t.beginTime));
  const end = parseClock(str(t.endTime));
  const timed = start !== null && end !== null && end > start && days.length > 0;
  const building = str(t.buildingDescription);
  const room = str(t.room);
  return {
    days: timed ? days : [],
    start: timed ? start : null,
    end: timed ? end : null,
    where: building ? decodeEntities(room ? `${building} ${room}` : building) : null,
  };
}

/** Banner lists one row per meeting pattern; rows with the same time on different days are merged. */
function mergeMeetings(list: MeetingTime[]): MeetingTime[] {
  const out: MeetingTime[] = [];
  for (const m of list) {
    const same = out.find((o) => o.start === m.start && o.end === m.end && o.where === m.where);
    if (same && m.start !== null) same.days = [...new Set([...same.days, ...m.days])].sort((a, b) => a - b);
    else if (!same) out.push({ ...m, days: [...m.days] });
  }
  return out;
}

function instructorOf(section: Record<string, unknown>): string | null {
  const faculty = Array.isArray(section.faculty) ? section.faculty.map(obj) : [];
  const primary = faculty.find((f) => f.primaryIndicator === true) ?? faculty[0];
  return primary ? str(primary.displayName) : null;
}

/** One Banner search row → LiveSection. Null when the row is missing its CRN or course. */
export function parseBannerSection(raw: unknown): LiveSection | null {
  const s = obj(raw);
  const subject = str(s.subject);
  const number = str(s.courseNumber);
  const crn = str(s.courseReferenceNumber);
  if (!subject || !number || !crn) return null;
  const capacity = int(s.maximumEnrollment);
  const enrolled = typeof s.enrollment === 'number' ? s.enrollment : null;
  const seatsOpen = int(s.seatsAvailable, capacity - (enrolled ?? capacity));
  const waitCapacity = int(s.waitCapacity);
  const waitTaken = int(s.waitCount);
  const waitOpen = int(s.waitAvailable, Math.max(0, waitCapacity - waitTaken));
  const credits = [s.creditHourLow, s.creditHours, s.creditHourHigh].find((c): c is number => typeof c === 'number' && Number.isFinite(c)) ?? null;
  const attributes = Array.isArray(s.sectionAttributes) ? s.sectionAttributes.map((a) => str(obj(a).code)).filter((c): c is string => c !== null) : [];
  const meetings = mergeMeetings((Array.isArray(s.meetingsFaculty) ? s.meetingsFaculty : []).map(readMeeting).filter((m): m is MeetingTime => m !== null));
  return {
    term: str(s.term) ?? '',
    course: `${subject.toUpperCase()} ${number.toUpperCase()}`,
    title: decodeEntities(str(s.courseTitle) ?? ''),
    crn,
    sectionNumber: str(s.sequenceNumber),
    campus: str(s.campusDescription) ? decodeEntities(str(s.campusDescription) as string) : null,
    method: str(s.instructionalMethodDescription),
    scheduleType: str(s.scheduleTypeDescription),
    credits,
    capacity,
    enrolled,
    seatsOpen,
    waitCapacity,
    waitTaken,
    waitOpen,
    status: seatStatus(seatsOpen, waitOpen),
    meetings: meetings.length ? meetings : [{ days: [], start: null, end: null, where: null }],
    instructor: instructorOf(s),
    nupath: [...new Set(attributes.map((a) => NUPATH_BY_BANNER_ATTRIBUTE[a]).filter((c): c is NUpathCode => Boolean(c)))],
  };
}

/** Banner's getTerms list → undergraduate semester terms (CPS quarters and Law terms are left out). */
export function parseBannerTerms(raw: unknown): ClassTerm[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((t) => {
    const code = str(obj(t).code);
    const description = decodeEntities(str(obj(t).description) ?? '');
    if (!code || !/^\d{6}$/.test(code) || !/semester/i.test(description) || /\bCPS\b|\bLaw\b/i.test(description)) return [];
    const parsed = parseTerm(code);
    return [{ code, label: parsed?.label ?? description.replace(/\s*\(View Only\)/i, ''), description, viewOnly: /view only/i.test(description) }];
  });
}
