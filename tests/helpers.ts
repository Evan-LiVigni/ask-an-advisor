import { SAMPLE_AUDIT_TEXT, SAMPLE_STUDENT_CONTEXT } from '../src/data/sample-audit';
import { BASE_CATALOG } from '../src/data/catalog/base-2026-27';
import { parseAuditText } from '../src/lib/audit-parser';
import { createCatalog } from '../src/lib/catalog/catalog';
import type { ToolContext } from '../src/lib/advisor/tool-context';
import type { StudentContext } from '../src/types/audit';

export const catalog = createCatalog(BASE_CATALOG.courses, BASE_CATALOG.edition);
export const sampleAudit = () => parseAuditText(SAMPLE_AUDIT_TEXT, { isSample: true });
export const NOW = new Date('2026-12-01T12:00:00Z');

export function sampleCtx(overrides: Partial<StudentContext> = {}): ToolContext {
  return { audit: sampleAudit(), context: { ...SAMPLE_STUDENT_CONTEXT, ...overrides }, catalog, now: NOW };
}
