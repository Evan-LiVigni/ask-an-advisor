import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { CourseCatalog } from '@/shared/catalog/catalog';

/** Everything a deterministic tool may read. Tools never call the model or the network. */
export interface ToolContext {
  audit: ParsedDegreeAudit | null;
  context: StudentContext;
  catalog: CourseCatalog;
  now: Date;
}
