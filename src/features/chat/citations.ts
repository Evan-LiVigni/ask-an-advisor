/**
 * Turns citation markers in advisor answers into links the chat renders as chips:
 * [§R09.3] points to a section of the student's audit, [src:3] to a Northeastern web page.
 */
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import type { WebSource } from '@/shared/types/chat';
import { prettyTitle } from '@/shared/format';

export const CITE_PREFIX = '#cite-';
/** Link titles starting with this mark a web page source chip. */
export const SOURCE_TITLE_PREFIX = 'Source: ';

/** [src:3], [src:3, src:5] and [src:3, 5]. */
const SRC_RE = /\[\s*src\s*:\s*(\d+(?:\s*,\s*(?:src\s*:\s*)?\d+)*)\s*\]/gi;

/** Every web page number the answer cites, in order, without repeats. */
export function citedSourceNumbers(markdown: string): number[] {
  const out: number[] = [];
  for (const m of markdown.matchAll(SRC_RE)) for (const n of m[1].match(/\d+/g) ?? []) if (!out.includes(Number(n))) out.push(Number(n));
  return out;
}

export function linkSources(markdown: string, sources: readonly WebSource[]): string {
  if (!sources.length) return markdown;
  return markdown.replace(SRC_RE, (match, inner: string) => {
    const nums = inner.match(/\d+/g) ?? [];
    const found = nums.map((n) => sources.find((s) => s.n === Number(n)));
    if (found.some((s) => !s)) return match;
    return found.map((s) => `[${s!.n}](<${s!.url.replace(/[<>\s]/g, encodeURIComponent)}> "${SOURCE_TITLE_PREFIX}${s!.title.replace(/["\\]/g, "'")}")`).join('');
  });
}

const GENERIC = /^(REQUIRED COURSES?|ELECTIVES?|PART \d+|REQUIRED COURSE:.*|PROGRAMMING OPTION)$/i;

export function citationLabels(audit: ParsedDegreeAudit | null): Map<string, string> {
  const map = new Map<string, string>();
  for (const b of audit?.requirements ?? []) {
    const blockTitle = prettyTitle(b.title.replace(/\s+-\s+.*$/, ''));
    map.set(b.id, blockTitle);
    const short = blockTitle.replace(/\s+(Concentration|Requirements)$/i, '');
    for (const s of b.subRequirements) map.set(s.id, GENERIC.test(s.label) ? `${short}: ${prettyTitle(s.label.replace(/:.*$/, ''))}` : prettyTitle(s.label));
  }
  return map;
}

/** [§R09.3], and the bare [R09.3] the model sometimes writes instead (never a markdown link's text). */
export const AUDIT_CITE_RE = /\[§\s*([A-Za-z0-9.]+)\]|\[(R\d{2}(?:\.\d+)*)\](?!\()/g;

export function linkCitations(markdown: string, labels: Map<string, string>): string {
  return markdown.replace(AUDIT_CITE_RE, (match, marked: string | undefined, bare: string | undefined) => {
    const id = marked ?? bare ?? '';
    const label = labels.get(id);
    return label ? `[§ ${label.replace(/[[\]\\]/g, '')}](${CITE_PREFIX}${id})` : match;
  });
}
