'use client';
/**
 * A Monday-to-Friday week with each course drawn at its meeting times. Used by the Class openings
 * tab (schedule options) and the Degree audit tab (the Husky Plan). Saturday and Sunday columns
 * appear only when a class meets then.
 */
import { DAY_SHORT, formatClock, formatRange } from '@/shared/schedule/time';
import type { MeetingTime, Weekday } from '@/shared/types/plan';

export interface WeekBlock {
  key: string;
  /** "FINA 3301" */
  label: string;
  /** Index into the tone-0 … tone-7 course colors. */
  tone: number;
  meetings: MeetingTime[];
  /** Drawn striped (a waitlisted section). */
  dashed?: boolean;
  /** Extra line for screen readers and the hover title. */
  detail?: string;
}

export const toneClass = (n: number) => `tone-${((n % 8) + 8) % 8}`;

export function WeekGrid({ blocks, compact = false, caption }: { blocks: WeekBlock[]; compact?: boolean; caption?: string }) {
  const timed = blocks.flatMap((b) => b.meetings.filter((m) => m.start !== null && m.end !== null && m.days.length).map((m) => ({ b, m })));
  const untimed = blocks.filter((b) => !b.meetings.some((m) => m.start !== null && m.days.length));
  const weekend = ([0, 6] as Weekday[]).filter((d) => timed.some(({ m }) => m.days.includes(d)));
  const days: Weekday[] = [...([1, 2, 3, 4, 5] as Weekday[]), ...weekend];
  const first = timed.length ? Math.min(...timed.map(({ m }) => m.start as number)) : 9 * 60;
  const last = timed.length ? Math.max(...timed.map(({ m }) => m.end as number)) : 17 * 60;
  const startHour = Math.min(9, Math.floor(first / 60));
  const endHour = Math.max(startHour + (compact ? 6 : 8), Math.ceil(last / 60));
  const perHour = compact ? 26 : 38;
  const height = (endHour - startHour) * perHour;
  const top = (min: number) => ((min - startHour * 60) / 60) * perHour;
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);

  return (
    <figure className="m-0">
      <div className="grid text-[10.5px]" style={{ gridTemplateColumns: `2.1rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div />
        {days.map((d) => (
          <div key={d} className="pb-1 text-center font-medium text-muted">
            {DAY_SHORT[d]}
          </div>
        ))}
        <div className="relative" style={{ height }}>
          {hours.map((h) => (
            <span key={h} className="absolute right-1 -translate-y-1/2 text-muted tabular" style={{ top: (h - startHour) * perHour }}>
              {h === startHour ? '' : formatClock(h * 60).replace(':00', '').replace(' ', '')}
            </span>
          ))}
        </div>
        {days.map((d) => (
          <div key={d} className="relative border-l border-line" style={{ height }}>
            {hours.slice(1, -1).map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-line/60" style={{ top: (h - startHour) * perHour }} />
            ))}
            {timed
              .filter(({ m }) => m.days.includes(d))
              .map(({ b, m }) => {
                const h = top(m.end as number) - top(m.start as number);
                return (
                  <div
                    key={`${b.key}-${m.start}`}
                    title={`${b.label} · ${formatRange(m.start as number, m.end as number)}${m.where ? ` · ${m.where}` : ''}${b.detail ? ` · ${b.detail}` : ''}`}
                    className={`tone-block ${toneClass(b.tone)} ${b.dashed ? 'tone-dashed' : ''} absolute inset-x-[2px] overflow-hidden rounded-[3px] px-1 py-0.5 leading-tight`}
                    style={{ top: top(m.start as number), height: Math.max(h - 1, 12) }}
                  >
                    <span className="block truncate font-semibold">{b.label}</span>
                    {!compact && h > 30 && <span className="block truncate text-muted">{formatRange(m.start as number, m.end as number)}</span>}
                  </div>
                );
              })}
          </div>
        ))}
      </div>
      {untimed.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          No set meeting time: {untimed.map((b) => b.label).join(', ')}
        </p>
      )}
      {caption && <figcaption className="sr-only">{caption}</figcaption>}
    </figure>
  );
}
