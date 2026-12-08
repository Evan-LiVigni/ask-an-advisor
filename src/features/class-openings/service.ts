/**
 * Live class openings: Banner first (Northeastern's own class search), SearchNEU as the backup,
 * and a three-minute cache so repeat looks are instant and Banner isn't asked twice for the same thing.
 * Runs on the Next.js server only.
 */
import { normalizeCourseCode } from '@/shared/academic/courses';
import { parseTerm, termForDate } from '@/shared/academic/terms';
import type { AuditTerm, NUpathCode } from '@/shared/types/audit';
import { BannerError, createBannerClient, type BannerClient } from '@/features/class-openings/banner/client';
import { BANNER_ATTRIBUTE_BY_NUPATH, BANNER_CAMPUS_CODE, parseBannerSection, parseBannerTerms } from '@/features/class-openings/banner/parse';
import { parseBannerPrerequisites, parseBannerRestrictions, parseBannerSubjects, type SectionDetails } from '@/features/class-openings/banner/section-details';
import { fetchSearchNeuCourse } from '@/features/class-openings/searchneu';
import type { ClassTerm, CourseOfferings, LiveLookup, LiveSection, LiveSource } from '@/features/class-openings/types';

export const LIVE_CACHE_MS = 3 * 60_000;
const TERMS_CACHE_MS = 60 * 60_000;
const INSTRUCTOR_CACHE_MS = 6 * 60 * 60_000;
/** Prerequisites and restrictions rarely change during registration. */
const DETAILS_CACHE_MS = 60 * 60_000;
/** Courses per Banner request. Banner's time grows with the number of sections returned. */
const COMBO_CHUNK = 12;
const MAX_COURSES_PER_LOOKUP = 48;

interface Cached<T> {
  value: T;
  at: number;
  source: LiveSource;
}

export interface ClassOpeningsServiceOptions {
  banner?: BannerClient;
  searchNeuFetch?: typeof fetch;
  now?: () => number;
}

export interface ClassOpeningsService {
  terms(signal?: AbortSignal): Promise<ClassTerm[]>;
  lookup(term: string, courses: string[], opts?: { signal?: AbortSignal; fresh?: boolean }): Promise<LiveLookup>;
  /** Open sections (seats or waitlist room) with one NUpath attribute, for a campus. */
  sectionsWithNupath(term: string, code: NUpathCode, campus: string | null, signal?: AbortSignal): Promise<LiveSection[]>;
  /** Fills in instructor names from SearchNEU. Best effort; leaves names empty on any problem. */
  addInstructors(term: string, sections: LiveSection[], signal?: AbortSignal): Promise<void>;
  /**
   * Banner's prerequisites and restrictions for some sections (at most 16 per call), by CRN. Best
   * effort: a section Banner didn't answer for is missing from the result.
   */
  sectionDetails?(term: string, crns: string[], signal?: AbortSignal): Promise<Map<string, SectionDetails>>;
}

/** Banner term code for a term: Fall 2026 → 202710, Spring 2027 → 202730, Summer 1 2027 → 202740. */
export function bannerTermCode(term: AuditTerm | null): string | null {
  if (!term || term.year === null) return null;
  switch (term.season) {
    case 'FALL':
      return `${term.year + 1}10`;
    case 'SPRING':
      return `${term.year}30`;
    case 'SUMMER_1':
      return `${term.year}40`;
    case 'SUMMER_FULL':
      return `${term.year}50`;
    case 'SUMMER_2':
      return `${term.year}60`;
    default:
      return null;
  }
}

/** The term a student most likely means: the planning term if Banner lists it, else the newest open term. */
export function defaultTerm(terms: readonly ClassTerm[], planningTerm: string | null, now = new Date()): ClassTerm | null {
  const open = terms.filter((t) => !t.viewOnly);
  const wanted = bannerTermCode(parseTerm(planningTerm));
  const match = wanted ? terms.find((t) => t.code === wanted) : undefined;
  if (match) return match;
  const current = termForDate(now);
  const upcoming = open.filter((t) => (parseTerm(t.code)?.sortKey ?? 0) >= current.sortKey).sort((a, b) => (parseTerm(a.code)?.sortKey ?? 0) - (parseTerm(b.code)?.sortKey ?? 0));
  return upcoming.find((t) => (parseTerm(t.code)?.sortKey ?? 0) > current.sortKey) ?? upcoming[0] ?? open[0] ?? terms[0] ?? null;
}

const combo = (course: string) => course.replace(' ', '');

async function inBatches<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

function groupByCourse(sections: LiveSection[], wanted: readonly string[]): CourseOfferings[] {
  return wanted.map((course) => {
    const list = sections.filter((s) => s.course === course).sort((a, b) => a.crn.localeCompare(b.crn));
    return { course, title: list[0]?.title ?? null, offered: list.length > 0, sections: list };
  });
}

export function createClassOpeningsService(options: ClassOpeningsServiceOptions = {}): ClassOpeningsService {
  const banner = options.banner ?? createBannerClient();
  const now = options.now ?? Date.now;
  const courseCache = new Map<string, Cached<CourseOfferings>>();
  const attributeCache = new Map<string, Cached<LiveSection[]>>();
  const instructorCache = new Map<string, { names: Map<string, string>; at: number }>();
  const subjectCache = new Map<string, { value: Map<string, string>; at: number }>();
  const detailsCache = new Map<string, { value: SectionDetails; at: number }>();
  let termsCache: { value: ClassTerm[]; at: number } | null = null;

  const fresh = <T>(c: Cached<T> | undefined): c is Cached<T> => Boolean(c && now() - c.at < LIVE_CACHE_MS);

  async function fromBanner(term: string, courses: string[], signal?: AbortSignal): Promise<CourseOfferings[]> {
    const chunks: string[][] = [];
    for (let i = 0; i < courses.length; i += COMBO_CHUNK) chunks.push(courses.slice(i, i + COMBO_CHUNK));
    const results = await Promise.all(chunks.map((chunk) => banner.search(term, { txt_subjectcoursecombo: chunk.map(combo).join(',') }, { signal, maxRows: 1500 })));
    const sections = results.flatMap((r) => r.rows.map(parseBannerSection).filter((s): s is LiveSection => s !== null));
    return groupByCourse(sections, courses);
  }

  async function fromSearchNeu(term: string, courses: string[], signal?: AbortSignal): Promise<CourseOfferings[]> {
    return inBatches(courses, 4, (course) => fetchSearchNeuCourse(term, course, { fetchImpl: options.searchNeuFetch, signal }));
  }

  return {
    async terms(signal) {
      if (termsCache && now() - termsCache.at < TERMS_CACHE_MS) return termsCache.value;
      const value = parseBannerTerms(await banner.terms(signal));
      if (value.length) termsCache = { value, at: now() };
      return value;
    },

    async lookup(term, rawCourses, opts = {}) {
      const courses = [...new Set(rawCourses.map((c) => normalizeCourseCode(c)).filter((c): c is string => c !== null))].slice(0, MAX_COURSES_PER_LOOKUP);
      const key = (c: string) => `${term}|${c}`;
      const missing = opts.fresh ? courses : courses.filter((c) => !fresh(courseCache.get(key(c))));
      let source: LiveSource = 'BANNER';
      let problem: string | null = null;

      if (missing.length) {
        let got: CourseOfferings[] | null = null;
        try {
          got = await fromBanner(term, missing, opts.signal);
        } catch (error) {
          if (error instanceof BannerError && error.problem === 'STOPPED') throw error;
          problem = `Northeastern's class search didn't answer (${error instanceof Error ? error.message : String(error)}), so these numbers come from SearchNEU and may be up to a day old.`;
          try {
            got = await fromSearchNeu(term, missing, opts.signal);
            source = 'SEARCHNEU';
          } catch (fallbackError) {
            const stale = courses.every((c) => courseCache.has(key(c)));
            if (!stale) throw new Error(`Live class data isn't available right now: ${problem} SearchNEU also failed (${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}).`);
            problem = "Neither Northeastern's class search nor SearchNEU answered, so these are the last numbers checked.";
          }
        }
        for (const offering of got ?? []) courseCache.set(key(offering.course), { value: offering, at: now(), source });
      }

      const entries = courses.map((c) => courseCache.get(key(c))).filter((c): c is Cached<CourseOfferings> => Boolean(c));
      const oldest = entries.reduce((a, c) => Math.min(a, c.at), now());
      if (entries.some((e) => e.source === 'SEARCHNEU')) source = 'SEARCHNEU';
      return {
        term,
        termLabel: parseTerm(term)?.label ?? null,
        courses: entries.map((e) => e.value),
        source,
        checkedAt: new Date(oldest).toISOString(),
        problem,
      };
    },

    async sectionsWithNupath(term, code, campus, signal) {
      const attribute = BANNER_ATTRIBUTE_BY_NUPATH[code];
      if (!attribute) return [];
      const campusCode = campus ? BANNER_CAMPUS_CODE[campus] : undefined;
      const k = `${term}|${attribute}|${campusCode ?? 'ALL'}`;
      const hit = attributeCache.get(k);
      if (fresh(hit)) return hit.value;
      const result = await banner.search(term, { txt_attribute: attribute, ...(campusCode ? { txt_campus: campusCode } : {}), chk_open_only: 'true' }, { signal, maxRows: 500 });
      const value = result.rows.map(parseBannerSection).filter((s): s is LiveSection => s !== null);
      attributeCache.set(k, { value, at: now(), source: 'BANNER' });
      return value;
    },

    async sectionDetails(term, crns, signal) {
      const out = new Map<string, SectionDetails>();
      const stopAfter = AbortSignal.timeout(10_000);
      const combined = signal ? AbortSignal.any([signal, stopAfter]) : stopAfter;
      let subjects = subjectCache.get(term);
      if (!subjects || now() - subjects.at > TERMS_CACHE_MS) {
        try {
          subjects = { value: parseBannerSubjects(await banner.subjects(term, combined)), at: now() };
          subjectCache.set(term, subjects);
        } catch {
          return out;
        }
      }
      const subjectMap = subjects.value;
      await inBatches([...new Set(crns)].slice(0, 16), 4, async (crn) => {
        const k = `${term}|${crn}`;
        const hit = detailsCache.get(k);
        if (hit && now() - hit.at < DETAILS_CACHE_MS) {
          out.set(crn, hit.value);
          return;
        }
        try {
          const raw = await banner.sectionDetails(term, crn, combined);
          const value: SectionDetails = { prerequisites: parseBannerPrerequisites(raw.prerequisites, subjectMap), restrictions: parseBannerRestrictions(raw.restrictions) };
          detailsCache.set(k, { value, at: now() });
          out.set(crn, value);
        } catch {
          // best effort: the course keeps its "check prerequisites" note
        }
      });
      return out;
    },

    async addInstructors(term, sections, signal) {
      const courses = [...new Set(sections.filter((s) => !s.instructor).map((s) => s.course))].slice(0, 12);
      const stopAfter = AbortSignal.timeout(6000);
      const combined = signal ? AbortSignal.any([signal, stopAfter]) : stopAfter;
      await inBatches(courses, 4, async (course) => {
        const k = `${term}|${course}`;
        let entry = instructorCache.get(k);
        if (!entry || now() - entry.at > INSTRUCTOR_CACHE_MS) {
          try {
            const offering = await fetchSearchNeuCourse(term, course, { fetchImpl: options.searchNeuFetch, signal: combined, timeoutMs: 5000 });
            entry = { names: new Map(offering.sections.filter((s) => s.instructor).map((s) => [s.crn, s.instructor as string])), at: now() };
            instructorCache.set(k, entry);
          } catch {
            return;
          }
        }
        for (const s of sections) if (s.course === course && !s.instructor) s.instructor = entry.names.get(s.crn) ?? null;
      });
    },
  };
}

const GLOBAL_KEY = '__askAnAdvisorClassOpenings';
/** Bump when the service gains methods, so a running dev server swaps in the new one on hot reload. */
export const SERVICE_VERSION = 2;

/** One shared service per server process (kept across hot reloads in development). */
export function classOpeningsService(): ClassOpeningsService {
  const g = globalThis as typeof globalThis & { [GLOBAL_KEY]?: { version: number; service: ClassOpeningsService } };
  if (g[GLOBAL_KEY]?.version !== SERVICE_VERSION) g[GLOBAL_KEY] = { version: SERVICE_VERSION, service: createClassOpeningsService() };
  return g[GLOBAL_KEY].service;
}
