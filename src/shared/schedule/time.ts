/** Meeting-time helpers shared by the class openings tab, the degree audit and the server. Pure. */
import type { MeetingTime, Weekday } from '@/shared/types/plan';

export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const DAY_LETTER = ['U', 'M', 'T', 'W', 'R', 'F', 'S'] as const;
export const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** "0950" or 950 → 590 minutes after midnight. Null when it isn't a time. */
export function parseClock(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n) || n < 0) return null;
  const h = Math.floor(n / 100);
  const m = n % 100;
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

/** 590 → "9:50 am". */
export function formatClock(minutes: number, withSuffix = true): string {
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = h24 < 12 ? 'am' : 'pm';
  return `${h12}:${String(m).padStart(2, '0')}${withSuffix ? ` ${suffix}` : ''}`;
}

/** "9:50–11:30 am", or "11:45 am–1:25 pm" when the range crosses noon. */
export function formatRange(start: number, end: number): string {
  const sameHalf = start < 720 === end < 720;
  return `${sameHalf ? formatClock(start, false) : formatClock(start)}–${formatClock(end)}`;
}

/** "Tue, Fri 9:50–11:30 am" or "Online, no set time". */
export function formatMeeting(m: MeetingTime): string {
  if (m.start === null || m.end === null || !m.days.length) return 'No set meeting time';
  return `${m.days.map((d) => DAY_SHORT[d]).join(', ')} ${formatRange(m.start, m.end)}`;
}

export function formatMeetings(meetings: readonly MeetingTime[]): string {
  const timed = meetings.filter((m) => m.start !== null && m.end !== null && m.days.length);
  return timed.length ? timed.map(formatMeeting).join('; ') : 'No set meeting time';
}

/** Two timed meetings share a day and their times overlap (back-to-back is fine). */
export function meetingsOverlap(a: MeetingTime, b: MeetingTime): boolean {
  if (a.start === null || a.end === null || b.start === null || b.end === null) return false;
  if (!a.days.some((d) => b.days.includes(d))) return false;
  return a.start < b.end && b.start < a.end;
}

export function meetingListsConflict(a: readonly MeetingTime[], b: readonly MeetingTime[]): boolean {
  return a.some((x) => b.some((y) => meetingsOverlap(x, y)));
}

/** Days with at least one timed meeting. */
export function daysUsed(lists: ReadonlyArray<readonly MeetingTime[]>): Weekday[] {
  const days = new Set<Weekday>();
  for (const list of lists) for (const m of list) if (m.start !== null) for (const d of m.days) days.add(d);
  return [...days].sort((a, b) => a - b);
}

export function earliestStart(lists: ReadonlyArray<readonly MeetingTime[]>): number | null {
  let best: number | null = null;
  for (const list of lists) for (const m of list) if (m.start !== null && (best === null || m.start < best)) best = m.start;
  return best;
}

export function latestEnd(lists: ReadonlyArray<readonly MeetingTime[]>): number | null {
  let best: number | null = null;
  for (const list of lists) for (const m of list) if (m.end !== null && (best === null || m.end > best)) best = m.end;
  return best;
}

/** Minutes of empty time between classes, added up over the week. Lower means a more compact week. */
export function idleMinutes(lists: ReadonlyArray<readonly MeetingTime[]>): number {
  let total = 0;
  for (const day of WEEKDAYS) {
    const blocks = lists
      .flatMap((l) => l)
      .filter((m) => m.start !== null && m.end !== null && m.days.includes(day))
      .map((m) => [m.start as number, m.end as number] as const)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < blocks.length; i += 1) total += Math.max(0, blocks[i][0] - blocks[i - 1][1]);
  }
  return total;
}
