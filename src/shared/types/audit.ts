/**
 * Ask an Advisor — parsed degree audit schema.
 *
 * Everything the advisor knows about a student comes from this structure. It is produced
 * deterministically by `src/lib/audit-parser` from a Northeastern DARS / myPAWS audit
 * (PDF, HTML, or text) and is never written to disk.
 */
import type { PlannedTerm } from '@/shared/types/plan';

/** Requirement-level status codes printed in the left margin of a DARS requirement block. */
export type RequirementStatus = 'OK' | 'IP' | 'NO' | 'NA' | 'OPT';

/**
 * Sub-requirement state. DARS prints "+" (complete), "-" (incomplete), "IP" (complete once
 * in-progress work finishes), "NA" (an OR'd alternative was satisfied).
 */
export type SubRequirementStatus = 'COMPLETE' | 'IN_PROGRESS' | 'INCOMPLETE' | 'NOT_APPLICABLE' | 'UNKNOWN';

export type RequirementCategory =
  | 'TOTAL_HOURS'
  | 'GPA'
  | 'UNIVERSITY'
  | 'NUPATH'
  | 'MAJOR'
  | 'CONCENTRATION'
  | 'MINOR'
  | 'ELECTIVES'
  | 'COOP'
  | 'INFORMATIONAL'
  | 'OTHER';

/** The 13 NUpath codes that appear on audits (11 requirements; writing has three codes). */
export type NUpathCode = 'ND' | 'EI' | 'IC' | 'FQ' | 'SI' | 'AD' | 'DD' | 'ER' | 'WF' | 'WD' | 'WI' | 'EX' | 'CE';

export type CourseStatus =
  | 'COMPLETED'
  | 'TRANSFER'
  | 'IN_PROGRESS'
  | 'PENDING_GRADE'
  | 'WITHDRAWN'
  | 'INCOMPLETE'
  | 'NOT_ENROLLED'
  | 'FAILED'
  | 'SUPERSEDED';

/**
 * Symbols DARS prints next to a course (see the myPAWS legend):
 * RP = repeat that replaces the first attempt, >X = earlier attempt that lost its credit,
 * R = repeatable course, (R) = required course, + / ++ = more course or title info.
 */
export type DarsCourseFlag = 'RP' | '>X' | 'R' | '(R)' | '+' | '++';

export type TermSeason = 'FALL' | 'SPRING' | 'SUMMER_1' | 'SUMMER_2' | 'SUMMER_FULL' | 'TRANSFER' | 'UNKNOWN';

export interface AuditTerm {
  /** Code exactly as printed, e.g. "FL24", "S125", "202510". */
  code: string;
  /** Human label, e.g. "Fall 2024". */
  label: string;
  season: TermSeason;
  year: number | null;
  /** Chronological sort key (year + fractional season offset). */
  sortKey: number;
}

export interface AuditCourse {
  /** Unique attempt key: `${courseCode}|${term}|${grade}`. */
  key: string;
  /** Normalized "SUBJ 1234". */
  courseCode: string;
  subject: string;
  number: string;
  title: string | null;
  term: AuditTerm | null;
  credits: number;
  grade: string | null;
  status: CourseStatus;
  flags: DarsCourseFlag[];
  countsTowardEarned: boolean;
  countsTowardInProgress: boolean;
  isTransfer: boolean;
  /** NUpath attributes this attempt is applied to on the audit. */
  nupath: NUpathCode[];
  /** Requirement / sub-requirement IDs the audit lists this attempt under. */
  appliedTo: string[];
  sourceLines: number[];
  supersededBy?: string;
}

export interface NeedsSummary {
  courses: number | null;
  hours: number | null;
  text: string;
}

export type CoursePatternKind = 'EXACT' | 'WILDCARD' | 'RANGE' | 'SUBJECT' | 'ATTRIBUTE' | 'TEXT';

/** One entry from a DARS "SELECT FROM" / "NOT FROM" course list. */
export interface CoursePattern {
  raw: string;
  kind: CoursePatternKind;
  subject?: string;
  number?: string;
  min?: number;
  max?: number;
  attribute?: NUpathCode;
}

export interface GpaLine {
  value: number | null;
  hours: number | null;
  points: number | null;
}

export interface SubRequirement {
  /** App-assigned ID, e.g. "R05.3" (block R05, third sub-requirement in print order). */
  id: string;
  label: string;
  /** DARS numbering, e.g. 3 for "3) FINANCE ELECTIVES". */
  number: number | null;
  status: SubRequirementStatus;
  rawMarker: string | null;
  /** True when DARS OR'd this sub-requirement with the previous one. */
  alternativeToPrevious: boolean;
  needs: NeedsSummary | null;
  selectFrom: CoursePattern[];
  notFrom: CoursePattern[];
  courseKeys: string[];
  earnedHours: number | null;
  inProgressHours: number | null;
  nupathCode: NUpathCode | null;
  notes: string[];
  sourceLine: number;
}

export interface RequirementBlock {
  /** App-assigned ID in print order: "R01", "R02", ... */
  id: string;
  title: string;
  status: RequirementStatus;
  category: RequirementCategory;
  alternativeToPrevious: boolean;
  requiredHours: number | null;
  earnedHours: number | null;
  inProgressHours: number | null;
  needs: NeedsSummary | null;
  gpa: GpaLine | null;
  subRequirements: SubRequirement[];
  /** Courses listed directly under the block rather than inside a sub-requirement. */
  courseKeys: string[];
  selectFrom: CoursePattern[];
  notFrom: CoursePattern[];
  notes: string[];
  sourceLine: number;
}

export type NUpathState = 'SATISFIED' | 'IN_PROGRESS' | 'REMAINING' | 'NOT_FOUND';

export interface NUpathStatusEntry {
  code: NUpathCode;
  name: string;
  status: NUpathState;
  satisfiedBy: string[];
  needs: NeedsSummary | null;
  source: { requirementId: string; subRequirementId: string | null; line: number } | null;
}

export interface CreditSummary {
  required: number;
  requiredSource: 'AUDIT' | 'DEFAULT';
  earned: number;
  inProgress: number;
  /** Required minus earned minus in-progress (never negative). */
  remainingAfterInProgress: number;
  /** Required minus earned (never negative). */
  remainingExcludingInProgress: number;
  /** "NEEDS:" hours printed on the audit's total-hours block, if any. */
  auditNeeds: number | null;
  transferEarned: number;
  northeasternEarned: number;
  /** Independent totals computed from the deduplicated course history. */
  computed: { earned: number; inProgress: number; transfer: number };
  source: 'AUDIT_SUMMARY' | 'COMPUTED_FROM_COURSES';
}

export interface GpaSummary {
  cumulative: number | null;
  gpaHours: number | null;
  qualityPoints: number | null;
  requiredMinimum: number;
  meetsMinimum: boolean | null;
}

export interface ExpectedGraduation {
  raw: string;
  /**
   * DARS prints "Month-Year" while a graduation date is planned, "MM/YYYY" once the student applied,
   * and "MM/DD/YYYY" once the degree is awarded.
   */
  status: 'IN_PROGRESS' | 'APPLIED' | 'AWARDED' | 'UNKNOWN';
  month: number | null;
  year: number | null;
}

export interface AuditHeader {
  /** Kept only for the student's own dashboard; never sent to the AI model. */
  studentName: string | null;
  programCode: string | null;
  catalogYear: string | null;
  college: string | null;
  degree: string | null;
  majors: string[];
  concentrations: string[];
  minors: string[];
  expectedGraduation: ExpectedGraduation | null;
  preparedAt: string | null;
  overallStatus: 'ALL_COMPLETE' | 'INCOMPLETE' | 'UNKNOWN';
  isSample: boolean;
}

export interface ReconciliationCheck {
  id: string;
  label: string;
  expected: number | null;
  actual: number | null;
  /** null = could not be evaluated (the audit didn't print the needed figure). */
  passed: boolean | null;
  detail: string;
}

export type AuditSourceFormat = 'PDF' | 'HTML' | 'TEXT';

export interface ParseReport {
  sourceFormat: AuditSourceFormat;
  /**
   * DETERMINISTIC: read directly from the audit text. AI_ASSISTED: Claude re-typed an unusual layout
   * into DARS lines, and every course line and figure was then verified against the original text.
   */
  method: 'DETERMINISTIC' | 'AI_ASSISTED';
  fileName: string | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  warnings: string[];
  checks: ReconciliationCheck[];
  stats: {
    lines: number;
    requirementBlocks: number;
    subRequirements: number;
    courseLines: number;
    uniqueCourses: number;
    /** Non-blank lines inside requirement blocks that matched no known DARS construct. */
    unrecognizedLines: number;
  };
  parsedAt: string;
}

export type ClassStanding = 'FRESHMAN' | 'SOPHOMORE' | 'JUNIOR' | 'SENIOR';

export interface ParsedDegreeAudit {
  schemaVersion: '1.0';
  header: AuditHeader;
  credits: CreditSummary;
  gpa: GpaSummary;
  classStanding: ClassStanding;
  nupath: NUpathStatusEntry[];
  requirements: RequirementBlock[];
  courses: AuditCourse[];
  parseReport: ParseReport;
}

export type AdvisorMode = 'GENERAL' | 'PERSONALIZED';

/**
 * Planning context a degree audit can't show: the co-op cycle, the term being planned, visa status.
 * Self-reported by the student; the advisor labels it as such and never treats it as audit data.
 */
export interface StudentContext {
  /** Next term the student is planning, e.g. "Fall 2027". */
  planningTerm: string | null;
  /** Upcoming full-time co-op terms, e.g. ["Spring 2027", "Summer 1 2027"]. */
  coopTerms: string[];
  /** Target graduation term, e.g. "Spring 2028". Defaults to the audit's expected graduation. */
  targetGraduation: string | null;
  /** F-1 / J-1 status. Used only to route enrollment-load questions to the Office of Global Services. */
  internationalStudent: boolean;
  /** Free-text notes (minor being considered, constraints). Never parsed for policy decisions. */
  notes: string | null;
  /** Schedules picked in the Class openings tab, one per term (the Husky Plan). Missing on older saves. */
  huskyPlan?: PlannedTerm[];
}

export const EMPTY_STUDENT_CONTEXT: StudentContext = {
  planningTerm: null,
  coopTerms: [],
  targetGraduation: null,
  internationalStudent: false,
  notes: null,
  huskyPlan: [],
};

/** Server-side, in-memory only. Wiped on "Clear audit data", inactivity, or server restart. */
export interface ChatSessionState {
  sessionId: string;
  audit: ParsedDegreeAudit | null;
  context: StudentContext;
  auditAttachedAt: number | null;
  createdAt: number;
  lastSeenAt: number;
  /** Timestamps of recent requests, for per-session rate limiting. */
  requestLog: number[];
  /** Signed-in owner of this browser session (their email), if any. */
  ownerEmail?: string | null;
  /** The saved copy of the attached audit, for signed-in users. */
  savedAuditId?: string | null;
  /** Set once the signed-in user's saved audit has been looked up, so it isn't restored twice. */
  restoreChecked?: boolean;
}

/* ------------------------------------------------------------------------------------------------
 * Advisor context: the de-identified view of the audit injected into the model's system prompt.
 * Field names follow the project brief (student_info, credit_totals, major_requirements, ...) so the
 * prompt, the tools, and the documentation all speak the same vocabulary.
 * ---------------------------------------------------------------------------------------------- */

export interface AdvisorCourseRef {
  course: string;
  title: string | null;
  term: string | null;
  credits: number;
  grade: string | null;
  status: CourseStatus;
  applied_to: string[];
}

export interface AdvisorRequirementItem {
  id: string;
  label: string;
  status: SubRequirementStatus | RequirementStatus;
  needs: string | null;
  courses: string[];
  select_from: string[];
  select_from_total: number;
  not_from: string[];
  nupath: NUpathCode | null;
  alternative_to_previous: boolean;
}

export interface AdvisorRequirementBlock {
  id: string;
  title: string;
  category: RequirementCategory;
  status: RequirementStatus;
  required_hours: number | null;
  earned_hours: number | null;
  in_progress_hours: number | null;
  needs: string | null;
  notes: string[];
  items: AdvisorRequirementItem[];
}

export interface AdvisorAuditContext {
  student_info: {
    program: string | null;
    program_code: string | null;
    catalog_year: string | null;
    college: string | null;
    majors: string[];
    concentrations: string[];
    minors: string[];
    expected_graduation: string | null;
    expected_graduation_status: ExpectedGraduation['status'] | null;
    class_standing: ClassStanding;
    audit_prepared: string | null;
    overall_status: AuditHeader['overallStatus'];
    is_sample: boolean;
  };
  gpa_summary: {
    cumulative: number | null;
    required_minimum: number;
    meets_minimum: boolean | null;
    other_gpa_requirements: Array<{ id: string; title: string; status: RequirementStatus; value: number | null }>;
  };
  credit_totals: {
    required: number;
    required_source: CreditSummary['requiredSource'];
    earned: number;
    in_progress: number;
    remaining: number;
    remaining_if_in_progress_not_completed: number;
    transfer_earned: number;
    audit_needs: number | null;
    source_requirement: string | null;
  };
  nupath_status: {
    satisfied: NUpathCode[];
    in_progress: NUpathCode[];
    remaining: NUpathCode[];
    not_found_on_audit: NUpathCode[];
    detail: Array<{ code: NUpathCode; name: string; status: NUpathState; courses: string[]; needs: string | null; cite: string | null }>;
  };
  major_requirements: {
    fulfilled: AdvisorRequirementBlock[];
    in_progress: AdvisorRequirementBlock[];
    unfulfilled: AdvisorRequirementBlock[];
  };
  general_electives: {
    requirement_ids: string[];
    hours: number | null;
    courses: string[];
  };
  completed_courses: AdvisorCourseRef[];
  in_progress_courses: AdvisorCourseRef[];
  other_course_attempts: AdvisorCourseRef[];
  /** Every ID the model may cite as [§ID]. */
  citation_ids: string[];
}
