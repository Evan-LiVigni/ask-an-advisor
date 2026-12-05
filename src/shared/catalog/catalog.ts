/** In-memory course catalog (pure: safe to import in the browser and in tests). */
import type { NUpathCode } from '@/shared/types/audit';
import type { CatalogCourseRecord } from '@/shared/catalog/data/base-2026-27';
import { normalizeCourseCode } from '@/shared/academic/courses';
import { parsePrereqExpression, type PrereqNode } from '@/shared/catalog/prereq-expr';

export interface CatalogCourse {
  code: string;
  title: string;
  hoursText: string;
  hoursMin: number | null;
  hoursMax: number | null;
  prerequisitesText: string | null;
  prerequisitesKnown: boolean;
  prereqTree: PrereqNode | null;
  nupath: NUpathCode[];
  notes: string[];
  source: string;
}

export interface CourseCatalog {
  edition: string;
  sources: string[];
  size: number;
  get(code: string): CatalogCourse | undefined;
  codes(): string[];
  withAttribute(attribute: NUpathCode): CatalogCourse[];
}

export function parseHours(text: string): { min: number | null; max: number | null } {
  const values = (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (!values.length) return { min: null, max: null };
  return { min: Math.min(...values), max: Math.max(...values) };
}

export function createCatalog(records: readonly CatalogCourseRecord[], edition: string, sources: string[] = []): CourseCatalog {
  const map = new Map<string, CatalogCourse>();
  for (const r of records) {
    const code = normalizeCourseCode(r.code);
    if (!code) continue;
    const hours = parseHours(r.hours);
    map.set(code, {
      code,
      title: r.title,
      hoursText: r.hours,
      hoursMin: hours.min,
      hoursMax: hours.max,
      prerequisitesText: r.prerequisites,
      prerequisitesKnown: r.prerequisitesKnown !== false,
      prereqTree: r.prerequisitesKnown === false ? null : parsePrereqExpression(r.prerequisites),
      nupath: r.nupath ?? [],
      notes: r.notes ?? [],
      source: r.source,
    });
  }
  return {
    edition,
    sources,
    size: map.size,
    get: (code) => {
      const normalized = normalizeCourseCode(code);
      return normalized ? map.get(normalized) : undefined;
    },
    codes: () => [...map.keys()],
    withAttribute: (attribute) => [...map.values()].filter((c) => c.nupath.includes(attribute)),
  };
}
