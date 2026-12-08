/** Browser-side calls to /api/major. Types only from the server modules, so nothing server-side is bundled. */
import type { MajorPayload } from '@/features/change-major/types';

async function call(input: string, init?: RequestInit): Promise<MajorPayload> {
  const res = await fetch(input, init);
  const body = (await res.json().catch(() => ({}))) as MajorPayload & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body;
}

export const fetchComparison = () => call('/api/major', { cache: 'no-store' });

export function uploadWhatIf(input: { file?: File | null; text?: string; sample?: boolean }): Promise<MajorPayload> {
  const form = new FormData();
  if (input.file) form.set('file', input.file);
  if (input.text) form.set('text', input.text);
  if (input.sample) form.set('sample', '1');
  return call('/api/major', { method: 'POST', body: form });
}

export const removeWhatIf = () => call('/api/major', { method: 'DELETE' });

/** A major from Northeastern's online catalog, as /api/major/programs lists it. */
export interface CatalogProgramOption {
  name: string;
  path: string;
}

export async function searchCatalogPrograms(q: string, signal?: AbortSignal): Promise<CatalogProgramOption[]> {
  const res = await fetch(`/api/major/programs?q=${encodeURIComponent(q)}`, { cache: 'no-store', signal });
  const body = (await res.json().catch(() => ({}))) as { programs?: CatalogProgramOption[]; error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body.programs ?? [];
}

/** Estimates the switch from the catalog's requirements for one major (its catalog path or exact name). */
export const estimateFromCatalog = (program: string) =>
  call('/api/major', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ program }) });
