'use client';
/** Saved degree audits for signed-in users, shown on the upload screen: open one instead of uploading again. */
import type { SavedAuditSummary } from '@/shared/types/chat';

interface Props {
  audits: SavedAuditSummary[];
  busy: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

const saved = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

export function SavedAudits({ audits, busy, onOpen, onDelete }: Props) {
  if (!audits.length) return null;
  return (
    <section aria-label="Your saved audits" className="mt-6 rounded-lg border border-line bg-panel">
      <h2 className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Your saved audits</h2>
      <ul className="divide-y divide-line">
        {audits.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{a.label}</p>
              <p className="truncate text-xs text-muted">
                {a.fileName ? `${a.fileName} · ` : ''}saved {saved(a.uploadedAt)}
                {a.active ? ' · open now' : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpen(a.id)}
              disabled={busy}
              className="rounded-md bg-red px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-ink disabled:opacity-60"
            >
              Open
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Delete the saved audit "${a.label}"?`)) onDelete(a.id);
              }}
              disabled={busy}
              className="text-sm text-muted underline underline-offset-2 hover:text-red-ink disabled:opacity-60"
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
