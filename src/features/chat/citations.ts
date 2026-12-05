/** Turns [§R09.3] markers in advisor answers into links the chat renders as citation chips. */
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import { prettyTitle } from '@/shared/format';

export const CITE_PREFIX = '#cite-';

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

export function linkCitations(markdown: string, labels: Map<string, string>): string {
  return markdown.replace(/\[§\s*([A-Za-z0-9.]+)\]/g, (match, id: string) => {
    const label = labels.get(id);
    return label ? `[§ ${label.replace(/[[\]\\]/g, '')}](${CITE_PREFIX}${id})` : match;
  });
}
