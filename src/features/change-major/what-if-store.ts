/**
 * Where the uploaded what-if audit lives while the app is open.
 *
 * It is tied to the current audit object in the session (src/features/auth/session-store.ts) with a
 * WeakMap, so it follows that audit's privacy rules without any change to the session store: it is
 * in memory only, never written to disk or logged, and it disappears when the current audit is
 * cleared, replaced, expires, or the server restarts. Tools find it from ctx.audit; the API route
 * finds it from session.audit. Both are the same object.
 */
import type { ParsedDegreeAudit } from '@/shared/types/audit';

export interface WhatIfEntry {
  audit: ParsedDegreeAudit;
  fileName: string | null;
  attachedAt: number;
}

const STORE_KEY = '__askAnAdvisorWhatIf';

function store(): WeakMap<ParsedDegreeAudit, WhatIfEntry> {
  // globalThis keeps entries across Next.js dev hot reloads, like the session store does.
  const g = globalThis as unknown as Record<string, WeakMap<ParsedDegreeAudit, WhatIfEntry> | undefined>;
  if (!g[STORE_KEY]) g[STORE_KEY] = new WeakMap();
  return g[STORE_KEY]!;
}

export function setWhatIf(current: ParsedDegreeAudit, entry: WhatIfEntry): void {
  store().set(current, entry);
}

export function getWhatIf(current: ParsedDegreeAudit | null | undefined): WhatIfEntry | null {
  return current ? (store().get(current) ?? null) : null;
}

export function clearWhatIf(current: ParsedDegreeAudit | null | undefined): void {
  if (current) store().delete(current);
}
