/**
 * Reads a program's "Program Requirements" tab from Northeastern's online catalog
 * (catalog.northeastern.edu, CourseLeaf) into plain requirement groups.
 *
 * The tab is a run of headings, paragraphs and `table.sc_courselist` course lists. Each list row is
 * one of:
 *   areaheader      "Required Economics Courses"   → starts a group
 *   course          "ECON 1115 | Principles … | 4"  → a required course (or an option, see below)
 *   or-row          "or ECON 4997"                 → an alternative to the course above
 *   comment         "Complete two of the following:" → the group becomes "pick N" (courses or SH)
 *   comment         "ECON 1200 to ECON 1999"       → a range of options
 *   areasubheader   a note or a sub-label          → ignored
 *
 * A "pick N" comment right under a heading (before any areaheader) covers everything up to the next
 * heading, including any areaheaders inside it ("Complete three of the following. Choose from one
 * group only." followed by a dozen groups).
 *
 * Pure text in, data out: no network, no AI model. Rules the catalog states in words (level caps,
 * minimum grades, "one group only") are kept as notes, not enforced, so results are estimates.
 */
import type { CoursePattern } from '@/shared/types/audit';

export interface CatalogSlot {
  /** Any one of these fills the slot ("MATH 1231 or MATH 1241 …"). */
  alternatives: CoursePattern[];
  hours: number;
}

export interface CatalogGroup {
  label: string;
  /** ALL: every slot is required. CHOOSE: pick `needCourses` courses or `needHours` SH from `options`. */
  kind: 'ALL' | 'CHOOSE';
  slots: CatalogSlot[];
  options: CoursePattern[];
  needCourses: number | null;
  needHours: number | null;
  /** The catalog's own wording for a CHOOSE group ("Complete two of the following:"). */
  instruction: string | null;
}

export interface CatalogSection {
  title: string;
  groups: CatalogGroup[];
}

export interface CatalogRequirements {
  sections: CatalogSection[];
  /** "128 total semester hours required" */
  totalHours: number | null;
  /** "2026–2027" when the page names its edition. */
  edition: string | null;
}

/** Headings whose lists aren't requirements a student fills with courses. */
const SKIP_SECTION = /universitywide|nupath|\bgpa\b|grade requirement|plan of study|experiential liberal arts|credit requirement|general electives?|admission|honors|\(optional\)/i;
/** The heading that closes the requirements proper; concentration or option lists may follow it. */
const PROGRAM_TOTAL = /^program\s+requirements?$/i;
/** Headings whose sub-sections are alternatives the student picks one of. */
const PICK_ONE_AREA = /concentrations?|options?|tracks?|specializations?/i;
/** The plain major among program options ("Philosophy Major (No Concentration)"). */
const PLAIN_OPTION = /no concentration|without a concentration/i;

const STANDARD_COURSE_SH = 4;

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };

export function htmlText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n === 160 ? 32 : n) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const classesOf = (attrs: string): string[] => (/\bclass\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '').split(/\s+/).filter(Boolean);

const firstNumber = (text: string): number | null => {
  const m = /(\d+(?:\.\d+)?)/.exec(text);
  return m ? Number(m[1]) : null;
};

const exact = (subject: string, number: string): CoursePattern => ({ raw: `${subject} ${number}`, kind: 'EXACT', subject, number });
const range = (subject: string, min: number, max: number): CoursePattern => ({ raw: `${subject} ${min}–${max}`, kind: 'RANGE', subject, min, max });

const SUBJECT = '([A-Z]{2,5})';

/** Course codes, ranges and "any PSYC course" phrases named in a line of catalog text. */
export function patternsIn(text: string): CoursePattern[] {
  const out: CoursePattern[] = [];
  let rest = text;
  const take = (re: RegExp, make: (m: RegExpExecArray) => CoursePattern | null) => {
    rest = rest.replace(re, (...args: unknown[]) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      const p = make(m);
      if (p) out.push(p);
      return ' ';
    });
  };
  // ECON 1200 to ECON 1999 · ECON 2990–ECON 3559 · ECON 1200-1999
  take(new RegExp(`\\b${SUBJECT}\\s*(\\d{4})\\s*(?:to|through|–|—|-)\\s*(?:${SUBJECT}\\s*)?(\\d{4})\\b`, 'g'), (m) =>
    m[3] && m[3] !== m[1] ? null : range(m[1], Number(m[2]), Number(m[4])),
  );
  // CS 2300 or higher
  take(new RegExp(`\\b${SUBJECT}\\s*(\\d{4})\\s+or\\s+(?:higher|above)\\b`, 'g'), (m) => range(m[1], Number(m[2]), 9999));
  // ECON 3000-level
  take(new RegExp(`\\b${SUBJECT}\\s*(\\d)000[- ]level\\b`, 'g'), (m) => range(m[1], Number(m[2]) * 1000, Number(m[2]) * 1000 + 999));
  // any PHYS course · five PSYC courses
  take(new RegExp(`\\bany\\s+${SUBJECT}\\s+courses?\\b`, 'g'), (m) => ({ raw: `Any ${m[1]}`, kind: 'SUBJECT', subject: m[1] }));
  take(new RegExp(`\\b(?:\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\s+${SUBJECT}\\s+courses?\\b`, 'gi'), (m) =>
    /^[A-Z]{2,5}$/.test(m[1]) ? { raw: `Any ${m[1]}`, kind: 'SUBJECT', subject: m[1] } : null,
  );
  // EXCEPT clauses name courses that do not count.
  rest = rest.replace(/\bexcept\b.*$/i, ' ');
  take(new RegExp(`\\b${SUBJECT}\\s*(\\d{4}(?:[A-Z](?![a-z]))?)(?!\\d)`, 'g'), (m) => exact(m[1], m[2]));
  return out;
}

/** "Complete two of the following" → 2 courses; "Complete 20 semester hours" → 20 SH; null when no count. */
export function countIn(text: string): { courses: number | null; hours: number | null } | null {
  const word = `(\\d+|${Object.keys(NUMBER_WORDS).join('|')})`;
  const m =
    new RegExp(`\\b(?:complete|choose|select|take)\\b(?:\\s+(?:at\\s+least|a\\s+minimum\\s+of|an?\\s+additional|any))?\\s+${word}\\b\\s*(semester\\s+hours?|sh\\b|credits?)?`, 'i').exec(text) ??
    new RegExp(`^${word}\\s+(semester\\s+hours?)\\b`, 'i').exec(text);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1].toLowerCase()];
  if (!n) return null;
  return m[2] ? { courses: null, hours: n } : { courses: n, hours: null };
}

const COURSE_START = new RegExp(`^(?:or\\s+)?${SUBJECT}\\s*\\d{4}`);

interface Row {
  classes: string[];
  first: string;
  hours: number | null;
}

function rowsOf(tableHtml: string): Row[] {
  const out: Row[] = [];
  for (const tr of tableHtml.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[2].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)];
    if (cells.length === 0) continue; // header rows use <th>
    const hoursCell = cells.find((c) => classesOf(c[1]).includes('hourscol'));
    out.push({
      classes: classesOf(tr[1]),
      first: htmlText(cells[0][2]),
      hours: hoursCell ? firstNumber(htmlText(hoursCell[2])) : null,
    });
  }
  return out;
}

/** The requirements tab ("Program Requirements" or "Major Requirements"): from its container to the next tab's. */
function requirementsHtml(page: string): string | null {
  const start = page.search(/id\s*=\s*"(?:program|major|degree)?requirementstextcontainer"/i);
  if (start < 0) return null;
  const after = page.slice(start + 10);
  const ends = [/id\s*=\s*"[a-z]+textcontainer"/i, /<h2\b[^>]*>\s*Print Options/i, /id\s*=\s*"footer"/i].map((re) => after.search(re)).filter((i) => i >= 0);
  return ends.length ? after.slice(0, Math.min(...ends)) : after;
}

export function parseCatalogRequirements(page: string): CatalogRequirements | null {
  const html = requirementsHtml(page);
  if (html === null) return null;
  const edition = /(\d{4})\s*[-–]\s*(\d{4})\s+Edition/i.exec(page);
  const text = htmlText(html);
  const total = /(\d{2,3})\s+total\s+semester\s+hours\s+required/i.exec(text);

  const sections: CatalogSection[] = [];
  let h2 = '';
  let h3: string | null = null;
  let skipping = false;
  let section: CatalogSection | null = null;
  let group: CatalogGroup | null = null;
  /** A "pick N" set right under a heading: it takes in everything until the next heading. */
  let headingChoose = false;

  const close = () => {
    if (group && section && (group.slots.length > 0 || group.options.length > 0 || group.kind === 'CHOOSE')) section.groups.push(group);
    group = null;
  };
  /** Past "Program Requirements" (the total), or under a "Concentrations"/"Program Options" heading. */
  let afterTotal = false;
  let pickOneArea = false;
  const heading = (title: string, level: 2 | 3) => {
    close();
    headingChoose = false;
    if (level === 2) {
      h2 = title;
      h3 = null;
      if (PROGRAM_TOTAL.test(title)) afterTotal = true;
      pickOneArea = afterTotal || PICK_ONE_AREA.test(title);
      skipping = pickOneArea || SKIP_SECTION.test(title);
      section = skipping ? null : { title, groups: [] };
      if (section) sections.push(section);
      return;
    }
    h3 = title;
    if (!pickOneArea) return;
    // Inside a list of concentrations or options: read only the plain major, or (before the total)
    // a sub-section that isn't itself a concentration ("Supporting Courses").
    const read = PLAIN_OPTION.test(title) || (!afterTotal && !PICK_ONE_AREA.test(title) && !SKIP_SECTION.test(title));
    skipping = !read;
    section = read ? { title, groups: [] } : null;
    if (section) sections.push(section);
  };
  const newGroup = (label: string, kind: CatalogGroup['kind']): CatalogGroup => ({ label, kind, slots: [], options: [], needCourses: null, needHours: null, instruction: null });
  const defaultLabel = () => h3 ?? h2;

  for (const token of html.matchAll(/<(h[234])\b[^>]*>([\s\S]*?)<\/\1>|<table\b([^>]*)>([\s\S]*?)<\/table>|<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    if (token[1]) {
      const level = token[1].toLowerCase() === 'h2' ? 2 : 3;
      heading(htmlText(token[2]), level);
      continue;
    }
    if (token[5] !== undefined) {
      // "Complete one course or experience from the following options." above a list makes the
      // whole list under this heading a pick list.
      const p = htmlText(token[5]);
      const count = countIn(p);
      if (!skipping && section && !group && !headingChoose && count && /\bfollowing\b/i.test(p) && !/general\s+electives?/i.test(p)) {
        group = newGroup(defaultLabel(), 'CHOOSE');
        headingChoose = true;
        group.needCourses = count.courses;
        group.needHours = count.hours;
        group.instruction = p;
      }
      continue;
    }
    if (skipping || !section || !classesOf(token[3]).includes('sc_courselist')) continue;
    for (const row of rowsOf(token[4])) {
      const is = (c: string) => row.classes.includes(c);
      if (is('areasubheader')) continue;
      if (is('areaheader')) {
        if (headingChoose) continue;
        close();
        group = newGroup(row.first, 'ALL');
        continue;
      }
      const isCourse = COURSE_START.test(row.first);
      const isOr = is('orclass') || /^or\s/i.test(row.first);

      if (!isCourse) {
        const count = countIn(row.first);
        const patterns = patternsIn(row.first);
        if (count && /general\s+electives?/i.test(row.first)) continue; // any course counts; the total covers it
        if (count) {
          if (headingChoose) continue; // a nested "pick one" inside a bigger pick list
          if (!group) {
            group = newGroup(defaultLabel(), 'CHOOSE');
            headingChoose = true;
          } else if (group.kind === 'ALL' && group.slots.length === 0) {
            group.kind = 'CHOOSE';
          } else {
            close();
            group = newGroup(row.first.replace(/:$/, '').slice(0, 80), 'CHOOSE');
          }
          const g: CatalogGroup = group;
          g.needCourses = count.courses;
          g.needHours = count.hours ?? (count.courses === null ? row.hours : null);
          g.instruction = row.first;
          g.options.push(...patterns);
          continue;
        }
        // Only "or any PHYS course" style rows add options; other comments are notes, even when
        // they mention a course ("Students with AP credit must take PSYC 2320").
        if (patterns.length === 0 || !/^(?:or\s+)?any\s/i.test(row.first)) continue;
        if (!group) group = newGroup(defaultLabel(), 'ALL');
        const g: CatalogGroup = group;
        if (g.kind === 'CHOOSE') g.options.push(...patterns);
        else if (isOr && g.slots.length > 0) g.slots[g.slots.length - 1].alternatives.push(...patterns);
        else g.slots.push({ alternatives: patterns, hours: row.hours ?? STANDARD_COURSE_SH });
        continue;
      }

      const codes = patternsIn(row.first);
      if (codes.length === 0) continue;
      if (!group) group = newGroup(defaultLabel(), 'ALL');
      const g: CatalogGroup = group;
      if (g.kind === 'CHOOSE') {
        g.options.push(...codes);
      } else if (isOr && g.slots.length > 0) {
        g.slots[g.slots.length - 1].alternatives.push(...codes);
      } else if (/\band\b/i.test(row.first) && codes.length > 1) {
        // "CHEM 1211 and CHEM 1212": a course and its lab, both required. The row's hours cover both
        // (labs are 1 SH), so the first gets the rest.
        const total = row.hours ?? STANDARD_COURSE_SH + codes.length - 1;
        codes.forEach((c, i) => g.slots.push({ alternatives: [c], hours: i === 0 ? Math.max(1, total - (codes.length - 1)) : 1 }));
      } else {
        g.slots.push({ alternatives: codes, hours: row.hours ?? STANDARD_COURSE_SH });
      }
    }
  }
  close();

  for (const s of sections) {
    for (const g of s.groups) {
      const seen = new Set<string>();
      g.options = g.options.filter((p) => !seen.has(p.raw) && seen.add(p.raw));
    }
  }

  return {
    sections: sections.filter((s) => s.groups.length > 0),
    totalHours: total ? Number(total[1]) : null,
    edition: edition ? `${edition[1]}–${edition[2]}` : null,
  };
}
