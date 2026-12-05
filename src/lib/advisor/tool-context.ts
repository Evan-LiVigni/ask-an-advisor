import type { ParsedDegreeAudit, StudentContext } from '../../types/audit';
import type { CourseCatalog } from '../catalog/catalog';

/** Everything a deterministic tool may read. Tools never call the model or the network. */
export interface ToolContext {
  audit: ParsedDegreeAudit | null;
  context: StudentContext;
  catalog: CourseCatalog;
  now: Date;
}
