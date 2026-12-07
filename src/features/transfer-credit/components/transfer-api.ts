/** Browser-side calls to /api/transfer. Types only from the server modules, so nothing server-side is bundled. */
import type { CheckResult } from '@/features/transfer-credit/service';
import type { FindResult } from '@/features/transfer-credit/reverse';
import type { CourseClaim, Situation } from '@/features/transfer-credit/rules';
import type { Institution, TransferCourseListing } from '@/features/transfer-credit/types';

export type { CheckResult, FindResult };

export interface SchoolDetails {
  school: Institution;
  departments: string[];
  courses: TransferCourseListing[];
  listedOn: string | null;
  departmentsSaved: number;
  problem: string | null;
}

async function call<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body;
}

export const searchSchools = (q: string, signal?: AbortSignal) => call<{ schools: Institution[] }>(`/api/transfer?q=${encodeURIComponent(q)}`, { signal });

export const fetchSchool = (code: string) => call<SchoolDetails>(`/api/transfer?school=${encodeURIComponent(code)}`);

export const checkTransfer = (body: { school: string; courses: CourseClaim[]; situation: Situation; chatQuestions?: string[] }) =>
  call<CheckResult>('/api/transfer', { method: 'POST', body: JSON.stringify({ action: 'check', ...body }) });

export const findEquivalents = (body: { schools?: string[]; group?: string | null; neuCourse?: string | null; nupath?: string | null; requirementId?: string | null }) =>
  call<FindResult>('/api/transfer', { method: 'POST', body: JSON.stringify({ action: 'find', ...body }) });

export const saveSchool = (code: string) =>
  call<{ school: Institution; departments: number; read: number; alreadySaved: number; remaining: number; problem: string | null }>('/api/transfer', {
    method: 'POST',
    body: JSON.stringify({ action: 'save-school', school: code }),
  });
