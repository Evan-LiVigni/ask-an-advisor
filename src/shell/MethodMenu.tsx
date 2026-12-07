'use client';
/**
 * The tool menu on the left of the page. Each entry picks what the left panel shows; the chat in
 * the middle stays the same on every tool.
 *
 * To add a tool: set ready: true on its entry below, then render its component for that id in
 * AdvisorApp's left panel (see the `method ===` checks there).
 */

export type MethodId = 'audit' | 'transfer' | 'change-major' | 'class-openings';

export interface Method {
  id: MethodId;
  label: string;
  hint: string;
  /** false shows the button greyed out as "Coming soon". */
  ready: boolean;
}

export const METHODS: Method[] = [
  { id: 'audit', label: 'Degree audit', hint: 'Progress and planning', ready: true },
  { id: 'transfer', label: 'Transfer credit', hint: 'Will a course count?', ready: true },
  { id: 'change-major', label: 'Change of major', hint: 'What-if comparison', ready: true }, // src/features/change-major
  { id: 'class-openings', label: 'Class openings', hint: 'Live seats, schedules', ready: true }, // src/features/class-openings
];

export function MethodMenu({ active, onPick }: { active: MethodId; onPick: (id: MethodId) => void }) {
  return (
    <nav
      aria-label="Tools"
      className="flex h-full gap-2 overflow-x-auto border-b border-line bg-panel p-3 lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:border-b-0 lg:border-r"
    >
      <p className="hidden px-1 pb-1 text-xs font-semibold uppercase tracking-wide text-muted lg:block">Tools</p>
      {METHODS.map((m) => {
        const current = m.id === active;
        return (
          <button
            key={m.id}
            type="button"
            disabled={!m.ready}
            onClick={() => onPick(m.id)}
            aria-current={current ? 'page' : undefined}
            className={`shrink-0 rounded-md border px-3 py-2 text-left lg:w-full ${
              current ? 'border-red bg-chip' : 'border-line hover:border-red'
            } disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:border-line`}
          >
            <span className="block whitespace-nowrap text-sm font-semibold text-ink">{m.label}</span>
            <span className="block whitespace-nowrap text-xs text-muted">{m.hint}</span>
          </button>
        );
      })}
    </nav>
  );
}
