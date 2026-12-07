/**
 * Weekly meeting times and the Husky Plan.
 *
 * The Husky Plan is the set of schedules a student picked in the Class openings tab, one per term.
 * It is saved with the student's planning details (so it follows a signed-in student's saved audit),
 * drawn on the Degree audit tab, and handed to the advisor chat inside <student_context>.
 */
import type { NUpathCode } from '@/shared/types/audit';

/** 0 = Sunday … 6 = Saturday (the order JavaScript's Date.getDay and SearchNEU use). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface MeetingTime {
  days: Weekday[];
  /** Minutes after midnight. Null for online or "time to be announced" sections. */
  start: number | null;
  end: number | null;
  /** Building and room, such as "Dodge Hall 050". */
  where: string | null;
}

export interface RequirementFill {
  /** Audit requirement id, such as "R08.2". */
  id: string;
  requirement: string;
}

export interface PlannedSection {
  /** "FINA 3301" */
  course: string;
  title: string | null;
  crn: string;
  credits: number;
  meetings: MeetingTime[];
  instructor: string | null;
  campus: string | null;
  /** Open seats when the student picked it. */
  seatsWhenChosen: number | null;
  /** True when the section had no open seat and the student would join the waitlist. */
  waitlisted: boolean;
  /** Open audit requirements this course was picked to fill. */
  countsToward: RequirementFill[];
  nupath: NUpathCode[];
  /** Prerequisites couldn't be checked from the loaded catalog data. */
  checkPrerequisites?: boolean;
}

export interface PlannedTerm {
  /** "Spring 2027" */
  term: string;
  /** Banner term code, "202730" */
  termCode: string;
  /** The schedule option the student picked, such as "Fewest days on campus". */
  optionLabel: string;
  /** ISO time the student picked it. */
  chosenAt: string;
  sections: PlannedSection[];
}
