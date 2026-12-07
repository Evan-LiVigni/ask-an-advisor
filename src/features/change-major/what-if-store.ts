/**
 * Where the uploaded what-if audit lives.
 *
 * In memory, it is tied to the current audit object in the session (src/features/auth/session-store.ts)
 * with a WeakMap, so it follows that audit's privacy rules: it disappears when the current audit is
 * cleared, replaced or expires. Tools find it from ctx.audit; the API routes find it from
 * session.audit. Both are the same object.
 *
 * For a signed-in student it is also saved, encrypted, in their account next to the saved audit it
 * was uploaded with (src/features/auth/saved-data.ts, what_if_audits), so it comes back after the app
 * restarts or on another visit. Pass `owner` to get, set and clear to use the account; without it
 * (signed out, or in tests) the what-if audit stays in memory only.
 *
 * When the student uploads a newer copy of their current audit, the what-if audit saved with the
 * older copy is reused as long as it still lists the same course record (comparePrograms' record
 * match). Deleting the saved audit, or all saved data, deletes its what-if audit too.
 */
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import { deleteWhatIf, saveWhatIf, savedWhatIfs } from '@/features/auth/saved-data';
import { comparePrograms, MIN_RECORD_MATCH } from '@/features/change-major/compare';

export interface WhatIfEntry {
  audit: ParsedDegreeAudit;
  fileName: string | null;
  attachedAt: number;
  /** Row id in the account's what_if_audits table, when it is saved there. */
  savedId?: string | null;
}

/** The signed-in student and the saved audit currently open. */
export interface WhatIfOwner {
  email: string;
  auditId: string | null;
}

const STORE_KEY = '__askAnAdvisorWhatIf';
const CHECKED_KEY = '__askAnAdvisorWhatIfChecked';

function store(): WeakMap<ParsedDegreeAudit, WhatIfEntry> {
  // globalThis keeps entries across Next.js dev hot reloads, like the session store does.
  const g = globalThis as unknown as Record<string, WeakMap<ParsedDegreeAudit, WhatIfEntry> | undefined>;
  if (!g[STORE_KEY]) g[STORE_KEY] = new WeakMap();
  return g[STORE_KEY]!;
}

/** Current audits whose account copy was already looked up, so the database is read once per audit. */
function checked(): WeakSet<ParsedDegreeAudit> {
  const g = globalThis as unknown as Record<string, WeakSet<ParsedDegreeAudit> | undefined>;
  if (!g[CHECKED_KEY]) g[CHECKED_KEY] = new WeakSet();
  return g[CHECKED_KEY]!;
}

/** Loads the account's saved what-if audit for this current audit into memory. */
function restore(current: ParsedDegreeAudit, owner: WhatIfOwner): WhatIfEntry | null {
  checked().add(current);
  try {
    for (const saved of savedWhatIfs(owner.email, owner.auditId)) {
      // One saved with another copy of the audit is only used if it lists the same course record.
      if (saved.auditId !== owner.auditId && comparePrograms(current, saved.audit).recordMatch.ratio < MIN_RECORD_MATCH) continue;
      const entry: WhatIfEntry = { audit: saved.audit, fileName: saved.fileName, attachedAt: Date.parse(saved.uploadedAt) || Date.now(), savedId: saved.id };
      store().set(current, entry);
      return entry;
    }
  } catch {
    // Saving is optional (for example Node without SQLite); the what-if audit then lives in memory only.
  }
  return null;
}

export function getWhatIf(current: ParsedDegreeAudit | null | undefined, owner?: WhatIfOwner | null): WhatIfEntry | null {
  if (!current) return null;
  const hit = store().get(current);
  if (hit) return hit;
  if (!owner || checked().has(current)) return null;
  return restore(current, owner);
}

/** Keeps the what-if audit for this current audit; with an owner and a saved audit, also in the account. Returns whether it was saved there. */
export function setWhatIf(current: ParsedDegreeAudit, entry: WhatIfEntry, owner?: WhatIfOwner | null): boolean {
  let savedId: string | null = null;
  if (owner?.auditId) {
    try {
      savedId = saveWhatIf(owner.email, owner.auditId, { audit: entry.audit, fileName: entry.fileName });
    } catch {
      savedId = null;
    }
  }
  store().set(current, { ...entry, savedId });
  checked().add(current);
  return savedId !== null;
}

export function clearWhatIf(current: ParsedDegreeAudit | null | undefined, owner?: WhatIfOwner | null): void {
  if (!current) return;
  const entry = getWhatIf(current, owner);
  store().delete(current);
  checked().add(current);
  if (owner && entry?.savedId) {
    try {
      deleteWhatIf(owner.email, entry.savedId);
    } catch {
      // Nothing more to do: the memory copy is already gone.
    }
  }
}
