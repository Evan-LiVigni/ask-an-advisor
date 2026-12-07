/**
 * Transfer credit types.
 *
 * Everything here comes from Northeastern's public Transfer Equivalency Database
 * (ugadmissions.northeastern.edu/transfercredit). The database is organized as
 * institution → department → rows, where each row maps one or more courses at the other school to
 * one or more Northeastern courses, with effective dates and NUpath attributes.
 */
import type { NUpathCode } from '@/shared/types/audit';

/** One school (or exam board, study-abroad program, NU IN site) in the database's Institution list. */
export interface Institution {
  /** The database's institution code (a FICE code such as "011210", or "F00380" for foreign schools). */
  code: string;
  name: string;
}

/** A course listed for an institution (from the database's Course list). */
export interface TransferCourseListing {
  /** Exactly as the database prints it: "ECO201", "ACC 2101", "CAS EC101", "CALCULUS AB". */
  code: string;
  title: string | null;
}

/** One Northeastern course on the right-hand side of a row. */
export interface NeuEquivalent {
  /** Normalized "ECON 1115", or null for "NO TRANSFER" / "NO AP CREDIT" rows. */
  code: string | null;
  title: string | null;
  /** XXXX 1990 / 2990 / 3990 / 4990 and rows labeled "Elective": counts as elective credit in that subject. */
  elective: boolean;
  /** The row says the course does not transfer ("NO TRANSFER", "NO AP CREDIT", "NO CREDIT"). */
  noCredit: boolean;
  /** Text as printed, e.g. "ACCT1201 - Financl Accounting & Reporting". */
  raw: string;
}

export interface EffectiveDates {
  /** As printed: "Fall 2022 to the present", "Full Summer 2015 to the present", or "." when blank. */
  raw: string;
  /** Term label the equivalency started, if printed ("Fall 2022"). */
  from: string | null;
  /** Term label it ended, or null when it runs "to the present" or isn't printed. */
  to: string | null;
  current: boolean;
}

/** One row of the database's results table. */
export interface EquivalencyRow {
  /** Department the row was listed under at the other school ("ECO", "CAS EC", "AP"). */
  department: string;
  /**
   * The other school's side. ALL: every course is needed together ("ACC101 and ACC102").
   * ANY: one of them is enough ("Any 1 of the following: WORLD HIST: MOD, WORLD HISTORY").
   */
  transferCourses: string[];
  transferMode: 'ALL' | 'ANY';
  /** Northeastern side; several entries mean the student receives all of them. */
  neu: NeuEquivalent[];
  effective: EffectiveDates;
  /** Legacy NU Core designations (for students who entered before Fall 2016). */
  nuCore: string[];
  /** NUpath attributes the database lists for the Northeastern side. */
  nupath: NUpathCode[];
  /** NUpath labels exactly as printed, kept so nothing is lost if a label isn't recognized. */
  nupathLabels: string[];
}

/** Everything saved about one institution. Files live in transfer-data/schools/<code>.json. */
export interface SchoolRecord {
  version: 1;
  code: string;
  name: string;
  source: string;
  /** When the department and course lists were read (YYYY-MM-DD). */
  listedOn: string | null;
  departments: string[];
  courses: TransferCourseListing[];
  /** Department → date its rows were read (YYYY-MM-DD). A department missing here hasn't been read yet. */
  departmentsRead: Record<string, string>;
  rows: EquivalencyRow[];
}

export interface InstitutionList {
  version: 1;
  source: string;
  retrieved: string;
  institutions: Institution[];
}
