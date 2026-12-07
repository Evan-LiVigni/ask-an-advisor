import type { NUpathCode } from '@/shared/types/audit';
import type { MeetingTime } from '@/shared/types/plan';

/** OPEN: a seat is free. WAITLIST: full, but the waitlist has room. FULL: neither. */
export type SeatStatus = 'OPEN' | 'WAITLIST' | 'FULL';

/** Where the numbers came from. Banner is Northeastern's own class search (live); SearchNEU refreshes on its own schedule. */
export type LiveSource = 'BANNER' | 'SEARCHNEU';

export interface LiveSection {
  /** Banner term code, "202730" */
  term: string;
  /** "FINA 3301" */
  course: string;
  title: string;
  crn: string;
  sectionNumber: string | null;
  /** "Boston", "Online", "London" … */
  campus: string | null;
  /** "Traditional", "Online", "Hybrid" */
  method: string | null;
  /** "Lecture", "Lab", "Seminar" */
  scheduleType: string | null;
  credits: number | null;
  capacity: number;
  enrolled: number | null;
  seatsOpen: number;
  waitCapacity: number;
  waitTaken: number;
  waitOpen: number;
  status: SeatStatus;
  meetings: MeetingTime[];
  /** Banner's public search hides instructors; they're filled in from SearchNEU when it answers. */
  instructor: string | null;
  /** NUpath attributes on this section, from Banner's section attributes. */
  nupath: NUpathCode[];
}

export interface CourseOfferings {
  course: string;
  title: string | null;
  /** False when the term has no sections of this course. */
  offered: boolean;
  sections: LiveSection[];
}

export interface LiveLookup {
  term: string;
  termLabel: string | null;
  courses: CourseOfferings[];
  source: LiveSource;
  /** ISO time the numbers were read (the oldest one, when some came from the short cache). */
  checkedAt: string;
  /** Set when the live search failed and something else was used. */
  problem: string | null;
}

export interface ClassTerm {
  /** Banner code, "202730" */
  code: string;
  /** "Spring 2027" */
  label: string;
  /** Banner's own description, "Spring 2027 Semester" */
  description: string;
  /** Past terms Banner shows as "(View Only)". */
  viewOnly: boolean;
}

export const seatStatus = (seatsOpen: number, waitOpen: number): SeatStatus => (seatsOpen > 0 ? 'OPEN' : waitOpen > 0 ? 'WAITLIST' : 'FULL');
