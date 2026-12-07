/** What /api/major returns. Shared by the route and the tab (types only, so nothing server-side is bundled). */
import type { ProgramComparison } from '@/features/change-major/compare';

export type { CourseMove, OpenRequirement, ProgramComparison, ProgramSide } from '@/features/change-major/compare';

export interface MajorPayload {
  /** false when no current audit is attached: the comparison needs one first. */
  hasCurrentAudit: boolean;
  /** The current audit is the built-in sample, so the sample what-if audit can be loaded. */
  sampleAvailable: boolean;
  fileName: string | null;
  comparison: ProgramComparison | null;
}
