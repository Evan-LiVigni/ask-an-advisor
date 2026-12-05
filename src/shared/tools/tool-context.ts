import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { WebSource } from '@/shared/types/chat';
import type { CourseCatalog } from '@/shared/catalog/catalog';

/** Everything a tool may read. Tools never call the chat model. */
export interface ToolContext {
  audit: ParsedDegreeAudit | null;
  context: StudentContext;
  catalog: CourseCatalog;
  now: Date;
  /** Web pages cited so far this turn. The website search adds to it so [src:N] numbers stay unique. */
  webSources?: WebSource[];
  /** Set when the student presses Stop, for tools that wait on a service. */
  signal?: AbortSignal;
}
