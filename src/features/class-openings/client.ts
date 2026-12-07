/** Browser-side calls for the Class openings tab. Same-origin; the session lives in an httpOnly cookie. */
import type { ScheduleResponse } from '@/features/class-openings/api';
import type { ClassTerm, LiveLookup } from '@/features/class-openings/types';

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? `Request failed (${res.status}).`;
  } catch {
    return `Request failed (${res.status}).`;
  }
}

export interface TermsPayload {
  terms: ClassTerm[];
  defaultTerm: string | null;
  campuses: string[];
}

export async function fetchClassTerms(signal?: AbortSignal): Promise<TermsPayload> {
  const res = await fetch('/api/class-openings/terms', { signal });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as TermsPayload;
}

export async function fetchSections(term: string, courses: string[], fresh = false): Promise<LiveLookup> {
  const q = new URLSearchParams({ term, courses: courses.join(','), ...(fresh ? { fresh: '1' } : {}) });
  const res = await fetch(`/api/class-openings/sections?${q}`);
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as LiveLookup;
}

export interface ScheduleRequestBody {
  term: string;
  prefs: {
    targetCredits: number;
    earliestStart: number | null;
    latestEnd: number | null;
    daysOff: number[];
    allowWaitlist: boolean;
    campus: string;
    includeOnline: boolean;
  };
  include: string[];
  exclude: string[];
  fresh?: boolean;
}

export async function requestSchedules(body: ScheduleRequestBody, signal?: AbortSignal): Promise<ScheduleResponse> {
  const res = await fetch('/api/class-openings/schedules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as ScheduleResponse;
}
