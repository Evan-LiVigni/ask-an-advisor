'use client';
/** Right side of the page for signed-in users: their saved chats, newest first. */
import type { SavedChatSummary } from '@/shared/types/chat';

interface Props {
  chats: SavedChatSummary[];
  activeId: string | null;
  disabled: boolean;
  problem: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onDeleteAll: () => void;
}

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

export function PastChats({ chats, activeId, disabled, problem, onNew, onOpen, onDelete, onDeleteAll }: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-display text-base font-semibold text-ink">Past chats</h2>
        <button
          type="button"
          onClick={onNew}
          disabled={disabled}
          className="rounded-md border border-line px-2.5 py-1 text-sm text-ink hover:border-red hover:text-red-ink disabled:opacity-50"
        >
          New chat
        </button>
      </div>
      {problem && <p className="m-3 rounded-md border border-red bg-chip px-3 py-2 text-xs text-red-ink">Saving isn&apos;t working: {problem}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        {chats.length === 0 ? (
          <p className="px-4 py-2 text-sm leading-relaxed text-muted">Your questions and answers are saved here, so you can come back to them.</p>
        ) : (
          <ul aria-label="Past chats">
            {chats.map((c) => (
              <li key={c.id} className={`group flex items-start gap-1 px-2 ${c.id === activeId ? 'bg-chip' : ''}`}>
                <button
                  type="button"
                  onClick={() => onOpen(c.id)}
                  disabled={disabled}
                  aria-current={c.id === activeId ? 'true' : undefined}
                  className="min-w-0 flex-1 rounded-md px-2 py-2 text-left hover:bg-chip disabled:opacity-60"
                >
                  <span className="line-clamp-2 text-sm text-ink">{c.title}</span>
                  <span className="mt-0.5 block text-xs text-muted">{when(c.updatedAt)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete "${c.title}"? This can't be undone.`)) onDelete(c.id);
                  }}
                  disabled={disabled}
                  aria-label={`Delete chat: ${c.title}`}
                  title="Delete chat"
                  className="mt-1.5 rounded px-1.5 text-lg leading-none text-muted opacity-60 hover:text-red-ink hover:opacity-100 focus:opacity-100 disabled:opacity-30"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="shrink-0 border-t border-line px-4 py-3">
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Delete all your saved chats and audits? This can\'t be undone.')) onDeleteAll();
          }}
          disabled={disabled}
          className="text-xs text-muted underline underline-offset-2 hover:text-red-ink disabled:opacity-50"
        >
          Delete all my saved data
        </button>
      </div>
    </div>
  );
}
