/**
 * Deterministic parser for Northeastern DARS / myPAWS degree audits.
 *
 * The audit is read line by line. Each non-blank line is one of:
 *   header field      PREPARED: … / PROGRAM CODE: … / CATALOG YEAR: … / GRADUATION DATE: …
 *   requirement       OK|NO|IP|NA|OPT  TITLE                      (left margin)
 *   sub-requirement   +|-|IP|OR|NA  n) LABEL                     (indented, numbered)
 *   counter           EARNED: … HOURS / IN-PROG … / NEEDS: … / x.xxx GPA
 *   course list       SELECT FROM: … / NOT FROM: …  (+ indented continuation lines)
 *   course line       TERM SUBJ#### HOURS GRADE TITLE
 *   note              any other text inside a requirement
 * Parsing stops at the LEGEND. Nothing is inferred: a figure the audit doesn't print stays null.
 */
import type {
  AuditCourse,
  AuditHeader,
  CoursePattern,
  ExpectedGraduation,
  GpaLine,
  NeedsSummary,
  NUpathCode,
  RequirementBlock,
  RequirementCategory,
  RequirementStatus,
  SubRequirement,
  SubRequirementStatus,
} from '@/shared/types/audit';
import { classifyAttempt, parseCourseLine } from '@/shared/academic/courses';
import { parseCoursePatterns } from '@/shared/academic/patterns';
import { monthFromName, parseTerm } from '@/shared/academic/terms';

export interface DarsTotals {
  blockId: string | null;
  requiredFromTitle: number | null;
  earned: number | null;
  inProgress: number | null;
  needs: number | null;
}

export interface DarsParseOutput {
  header: AuditHeader;
  requirements: RequirementBlock[];
  courses: AuditCourse[];
  totals: DarsTotals;
  warnings: string[];
  stats: { lines: number; requirementBlocks: number; subRequirements: number; courseLines: number; uniqueCourses: number; unrecognizedLines: number };
}

const NUPATH_CODE_LIST = ['ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER', 'WF', 'WD', 'WI', 'EX', 'CE'] as const;
const CODE_IN_PARENS = new RegExp(String.raw`\((${NUPATH_CODE_LIST.join('|')})\)`);

const NUPATH_KEYWORDS: ReadonlyArray<[RegExp, NUpathCode]> = [
  [/WRITING[- ]INTENSIVE/, 'WI'],
  [/ADVANCED WRITING/, 'WD'],
  [/FIRST[- ]YEAR WRITING|WRITING IN THE FIRST YEAR/, 'WF'],
  [/NATURAL (?:AND|&|\/) ?DESIGNED/, 'ND'],
  [/CREATIVE EXPRESS/, 'EI'],
  [/INTERPRETING CULTURE/, 'IC'],
  [/FORMAL (?:AND|&|\/) ?QUANT|QUANTITATIVE REASONING/, 'FQ'],
  [/SOCIETIES/, 'SI'],
  [/USING DATA/, 'AD'],
  [/DIFFERENCE|DIVERSITY/, 'DD'],
  [/ETHICAL/, 'ER'],
  [/INTEGRATING KNOWLEDGE|INTEGRATION (?:OF )?EXPERIENCE|THROUGH EXPERIENCE/, 'EX'],
  [/CAPSTONE/, 'CE'],
];

export function detectNupathCode(label: string, allowKeywords: boolean): NUpathCode | null {
  const upper = label.toUpperCase();
  const paren = CODE_IN_PARENS.exec(upper);
  if (paren) return paren[1] as NUpathCode;
  if (!allowKeywords) return null;
  for (const [re, code] of NUPATH_KEYWORDS) if (re.test(upper)) return code;
  return null;
}

export function categorize(title: string, status: RequirementStatus): RequirementCategory {
  const t = title.toUpperCase();
  if (/TOTAL\s+(?:SEMESTER\s+)?HOURS|TOTAL\s+CREDITS|MINIMUM\s+(?:SEMESTER\s+)?HOURS|HOURS\s+REQUIRED|^\d{3}\s*(?:SH|SEMESTER HOURS)/.test(t)) return 'TOTAL_HOURS';
  if (/\bGPA\b|GRADE POINT/.test(t)) return 'GPA';
  if (/NU\s?PATH|NU CORE|GENERAL EDUCATION/.test(t)) return 'NUPATH';
  if (/CONCENTRATION/.test(t)) return 'CONCENTRATION';
  if (/\bMINOR\b/.test(t)) return 'MINOR';
  if (/CO-?OP\b|EXPERIENTIAL|EXPERIENCE REQUIREMENT/.test(t)) return 'COOP';
  if (/GENERAL ELECTIVE|FREE ELECTIVE|OPEN ELECTIVE|NOT APPLIED|NOT USED|OTHER COURSES|UNUSED COURSES/.test(t)) return 'ELECTIVES';
  if (/UNIVERSITY ?WIDE|UNIVERSITY REQUIREMENT|WRITING REQUIREMENT|FIRST[- ]YEAR WRITING|ADVANCED WRITING|RESIDENCY/.test(t)) return 'UNIVERSITY';
  if (status === 'OPT' || /INFORMATION|ADVISORY|PLANNED COURSES/.test(t)) return 'INFORMATIONAL';
  if (/MAJOR|BUSINESS|\bCORE\b|REQUIRED COURSES|SUPPORTING|FOUNDATION|PROGRAM REQUIREMENTS|DEGREE REQUIREMENTS/.test(t)) return 'MAJOR';
  return 'OTHER';
}

const HEADER_KEYS: ReadonlyArray<[RegExp, keyof HeaderAccumulator]> = [
  [/^(?:DATE\s+)?PREPARED$|^AUDIT DATE$|^RUN DATE$|^DATE RUN$|^AUDIT RUN$/, 'preparedAt'],
  [/^(?:STUDENT(?: NAME)?|NAME)$/, 'studentName'],
  [/^(?:STUDENT\s+)?ID$|^NUID$|^STUDENT NUMBER$/, 'ignored'],
  [/^PROGRAM CODE$|^PROGRAM ID$/, 'programCode'],
  [/^PROGRAM(?: NAME)?$/, 'program'],
  [/^CATALOG(?: YEAR| TERM)?$/, 'catalogYear'],
  [/^(?:EXPECTED\s+)?GRAD(?:UATION)?(?:\s+DATE)?$/, 'graduation'],
  [/^COLLEGE$|^SCHOOL$/, 'college'],
  [/^DEGREE$/, 'degree'],
  [/^MAJORS?$/, 'majors'],
  [/^CONCENTRATIONS?$/, 'concentrations'],
  [/^MINORS?$/, 'minors'],
];

interface HeaderAccumulator {
  preparedAt: string | null;
  studentName: string | null;
  ignored: string | null;
  programCode: string | null;
  program: string | null;
  catalogYear: string | null;
  graduation: string | null;
  college: string | null;
  degree: string | null;
  majors: string[];
  concentrations: string[];
  minors: string[];
}

const HEADER_SEGMENT = /([A-Za-z][A-Za-z .()/]{1,28}?):\s*(.*?)(?=\s{2,}[A-Za-z][A-Za-z .()/]{1,28}?:\s|$)/g;

function parseHeaderLine(trimmed: string, acc: HeaderAccumulator): boolean {
  let matched = false;
  HEADER_SEGMENT.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HEADER_SEGMENT.exec(trimmed)) !== null) {
    const key = m[1].trim().toUpperCase().replace(/\s+/g, ' ');
    const value = m[2].trim();
    const entry = HEADER_KEYS.find(([re]) => re.test(key));
    if (!entry) continue;
    matched = true;
    const field = entry[1];
    if (!value) continue;
    if (field === 'majors' || field === 'concentrations' || field === 'minors') {
      for (const v of value.split(/\s*;\s*/)) if (v && !acc[field].some((x) => x.toUpperCase() === v.toUpperCase())) acc[field].push(v);
    } else if (acc[field] === null) {
      acc[field] = value;
    }
    if (m[0].length === 0) HEADER_SEGMENT.lastIndex += 1;
  }
  return matched;
}

export function parseExpectedGraduation(raw: string | null): ExpectedGraduation | null {
  if (!raw) return null;
  const text = raw.trim();
  const monthYear = /^([A-Za-z]{3,9})[-\s/](\d{4})$/.exec(text);
  if (monthYear) return { raw: text, status: 'IN_PROGRESS', month: monthFromName(monthYear[1]), year: Number(monthYear[2]) };
  const mmYyyy = /^(\d{1,2})\/(\d{4})$/.exec(text);
  if (mmYyyy) return { raw: text, status: 'APPLIED', month: Number(mmYyyy[1]), year: Number(mmYyyy[2]) };
  const full = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(text);
  if (full) {
    const y = Number(full[3]);
    return { raw: text, status: 'AWARDED', month: Number(full[1]), year: y < 100 ? 2000 + y : y };
  }
  const loose = /([A-Za-z]{3,9})\D{0,3}(\d{4})/.exec(text);
  return { raw: text, status: 'UNKNOWN', month: loose ? monthFromName(loose[1]) : null, year: loose ? Number(loose[2]) : null };
}

const SUB_RE = /^\s*(IP[+-]?|\+|-|OR|NA|OK|NO)\s*(\d{1,2})\)\s*(.*)$/;
const REQ_RE = /^(\s*)(OK|NO|IP|NA|OPT)\s+(.+)$/;
const STATUS_WORD_RE = /^(.+?)\s{2,}(COMPLETE|COMPLETED|NOT COMPLETE|INCOMPLETE|IN[- ]PROGRESS|SATISFIED|NOT SATISFIED)\s*$/i;
const NOTE_STARTING_WITH_NO = /^NO\s+(MORE|COURSE|COURSES|GRADE|GRADES|CREDIT|CREDITS|DOUBLE|PASS|TRANSFER|LONGER|MINIMUM|MAXIMUM|S\/U)\b/;
const EARNED_RE = /\bEARNED:?\s*(\d+(?:\.\d+)?)\s*(?:HOURS?|SH|CREDITS?)(?:\s*[,/]?\s*(\d+)\s*COURSES?)?/;
const IP_RE = /\bIN[- ]?PROG(?:RESS)?:?\s*(\d+(?:\.\d+)?)\s*(?:HOURS?|SH|CREDITS?)(?:\s*[,/]?\s*(\d+)\s*COURSES?)?/;
const NEEDS_RE = /\bNEEDS?:?\s*(\d+(?:\.\d+)?)\s*(HOURS?|SH|CREDITS?|COURSES?)(?:\s*(?:AND|,|\/)?\s*(\d+(?:\.\d+)?)\s*(HOURS?|SH|CREDITS?|COURSES?))?/;
const GPA_VALUE_RE = /(?:^|\s)(\d\.\d{2,3})\s+GPA\b|\bGPA:?\s+(\d\.\d{2,3})\b/;
const GPA_POINTS_RE = /HOURS?:?\s*(\d+(?:\.\d+)?)\s+(?:QUALITY\s+)?POINTS?:?\s*(\d+(?:\.\d+)?)/;
const LIST_RE = /^(.*?)\b(SELECT FROM|NOT FROM|CHOOSE FROM|COURSES FROM)\s*:?\s*(.*)$/i;
const DECORATIVE_RE = /^[=\-_*~#.]{5,}$/;
const PAGE_RE = /^(?:PAGE\s+\d+(?:\s+OF\s+\d+)?|\d+\s+OF\s+\d+)$/i;
const BANNER_TITLE_RE = /^(?:NORTHEASTERN UNIVERSITY|(?:UNDERGRADUATE\s+)?DEGREE AUDIT(?: REPORT)?|MY ?PAWS.*|\*+\s*SAMPLE.*\*+)$/i;
const OVERALL_INCOMPLETE_RE = /AT LEAST ONE REQUIREMENT HAS NOT BEEN (?:SATISFIED|COMPLETED)/i;
const OVERALL_COMPLETE_RE = /ALL REQUIREMENTS (?:HAVE BEEN )?(?:COMPLETED?|SATISFIED)/i;
const LEGEND_RE = /^(?:LEGEND|KEY TO SYMBOLS|EXPLANATION OF (?:CODES|SYMBOLS))\b/i;
const DATA_LOOKING_RE = /\b[A-Z]{2,4}\s?\d{4}\b.*\b\d{1,2}\.\d{1,2}\b/;
const REQUIRED_HOURS_IN_TITLE = /(\d{2,3}(?:\.\d+)?)\s*(?:SH|S\.H\.|SEMESTER HOURS|HOURS|CREDITS)\b/i;
const GPA_MIN_IN_TITLE = /(\d\.\d{2,3})\s*(?:GPA\s*)?(?:REQUIRED|MINIMUM)|MINIMUM\s*(?:GPA\s*)?(?:OF\s*)?(\d\.\d{2,3})/i;

function markerStatus(marker: string): SubRequirementStatus {
  switch (marker) {
    case '+':
    case 'OK':
      return 'COMPLETE';
    case '-':
    case 'NO':
    case 'IP-':
      return 'INCOMPLETE';
    case 'IP':
    case 'IP+':
      return 'IN_PROGRESS';
    case 'NA':
      return 'NOT_APPLICABLE';
    default:
      return 'UNKNOWN';
  }
}

function statusWordToRequirement(word: string): RequirementStatus {
  const w = word.toUpperCase().replace(/[- ]/g, '');
  if (w === 'COMPLETE' || w === 'COMPLETED' || w === 'SATISFIED') return 'OK';
  if (w === 'INPROGRESS') return 'IP';
  return 'NO';
}

function needsText(courses: number | null, hours: number | null): string {
  const parts: string[] = [];
  if (courses !== null) parts.push(`${courses} ${courses === 1 ? 'course' : 'courses'}`);
  if (hours !== null) parts.push(`${Number.isInteger(hours) ? hours : hours.toFixed(2)} SH`);
  return parts.join(' and ') || 'unspecified';
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(/[\s.:]+$/, '').trim();
}

type Target = RequirementBlock | SubRequirement;

function isSub(t: Target): t is SubRequirement {
  return 'label' in t;
}

export function parseDarsLines(lines: readonly string[], options: { isSample?: boolean } = {}): DarsParseOutput {
  const acc: HeaderAccumulator = {
    preparedAt: null, studentName: null, ignored: null, programCode: null, program: null, catalogYear: null,
    graduation: null, college: null, degree: null, majors: [], concentrations: [], minors: [],
  };
  let overallStatus: AuditHeader['overallStatus'] = 'UNKNOWN';
  const blocks: RequirementBlock[] = [];
  const attempts = new Map<string, AuditCourse>();
  const warnings: string[] = [];
  const unrecognizedSamples: string[] = [];
  let current: RequirementBlock | null = null;
  let currentSub: SubRequirement | null = null;
  let pendingOr = false;
  let list: { kind: 'select' | 'not'; target: Target } | null = null;
  let inLegend = false;
  let courseLines = 0;
  let unrecognized = 0;
  let missingGradeLines = 0;

  const target = (): Target | null => currentSub ?? current;

  const applyCounters = (upper: string, t: Target): boolean => {
    let hit = false;
    const earned = EARNED_RE.exec(upper);
    if (earned) {
      t.earnedHours = Number.parseFloat(earned[1]);
      hit = true;
    }
    const ip = IP_RE.exec(upper);
    if (ip) {
      t.inProgressHours = Number.parseFloat(ip[1]);
      hit = true;
    }
    const needs = NEEDS_RE.exec(upper);
    if (needs) {
      let courses: number | null = null;
      let hours: number | null = null;
      const assign = (value: string | undefined, unit: string | undefined) => {
        if (!value || !unit) return;
        if (unit.startsWith('COURSE')) courses = Number.parseFloat(value);
        else hours = Number.parseFloat(value);
      };
      assign(needs[1], needs[2]);
      assign(needs[3], needs[4]);
      t.needs = { courses, hours, text: needsText(courses, hours) };
      hit = true;
    }
    if (!isSub(t)) {
      const gpa = GPA_VALUE_RE.exec(upper);
      if (gpa) {
        const value = Number.parseFloat(gpa[1] ?? gpa[2]);
        const points = GPA_POINTS_RE.exec(upper);
        const line: GpaLine = { value, hours: points ? Number.parseFloat(points[1]) : null, points: points ? Number.parseFloat(points[2]) : null };
        t.gpa = line;
        hit = true;
      }
    }
    return hit;
  };

  const addPatterns = (kind: 'select' | 'not', t: Target, text: string) => {
    const patterns: CoursePattern[] = parseCoursePatterns(text);
    if (kind === 'select') t.selectFrom.push(...patterns);
    else t.notFrom.push(...patterns);
  };

  const addNote = (t: Target, text: string) => {
    if (t.notes.length < 8) t.notes.push(text.slice(0, 240));
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNo = i + 1;
    const trimmed = raw.trim();
    if (!trimmed) {
      list = null;
      continue;
    }
    if (inLegend) continue;
    if (LEGEND_RE.test(trimmed)) {
      inLegend = true;
      continue;
    }
    if (DECORATIVE_RE.test(trimmed) || PAGE_RE.test(trimmed) || BANNER_TITLE_RE.test(trimmed)) {
      list = null;
      continue;
    }
    const upper = trimmed.toUpperCase();
    if (OVERALL_INCOMPLETE_RE.test(upper)) {
      overallStatus = 'INCOMPLETE';
      continue;
    }
    if (OVERALL_COMPLETE_RE.test(upper) && !current) {
      overallStatus = 'ALL_COMPLETE';
      continue;
    }

    // Header fields (also repeated at the top of each PDF page; never treated as notes).
    if (/^[A-Za-z][A-Za-z .()/]{1,28}?:\s/.test(trimmed) && parseHeaderLine(trimmed, acc)) continue;

    // Sub-requirement.
    const sub = SUB_RE.exec(raw);
    if (sub && current) {
      const [, marker, , rest] = sub;
      const index = current.subRequirements.length + 1;
      const labelUpper = rest.toUpperCase();
      const listInLabel = LIST_RE.exec(rest);
      const label = cleanTitle((listInLabel ? listInLabel[1] : rest).replace(NEEDS_RE, '').replace(EARNED_RE, '').replace(IP_RE, ''));
      const allowKeywords = current.category === 'NUPATH' || current.category === 'UNIVERSITY';
      const entry: SubRequirement = {
        id: `${current.id}.${index}`,
        label: label || `Part ${index}`,
        number: Number.parseInt(sub[2], 10),
        status: markerStatus(marker),
        rawMarker: marker,
        alternativeToPrevious: pendingOr || marker === 'OR',
        needs: null,
        selectFrom: [],
        notFrom: [],
        courseKeys: [],
        earnedHours: null,
        inProgressHours: null,
        nupathCode: detectNupathCode(label, allowKeywords),
        notes: [],
        sourceLine: lineNo,
      };
      current.subRequirements.push(entry);
      currentSub = entry;
      pendingOr = false;
      list = null;
      applyCounters(labelUpper, entry);
      if (listInLabel) {
        const kind = listInLabel[2].toUpperCase() === 'NOT FROM' ? 'not' : 'select';
        addPatterns(kind, entry, listInLabel[3]);
        list = { kind, target: entry };
      }
      continue;
    }

    // Requirement block (left margin status code, or a trailing status word).
    const req = REQ_RE.exec(raw);
    const statusWord = !req && !parseCourseLine(raw) ? STATUS_WORD_RE.exec(trimmed) : null;
    const reqIndent = req ? req[1].length : (raw.length - raw.trimStart().length);
    const reqTitleRaw = req ? req[3] : statusWord ? statusWord[1] : null;
    if (
      reqTitleRaw !== null &&
      (reqIndent <= 4 || !current) &&
      !/^\d{1,2}\)/.test(reqTitleRaw.trim()) &&
      !NOTE_STARTING_WITH_NO.test(upper) &&
      /[A-Z]{3}/i.test(reqTitleRaw)
    ) {
      const status: RequirementStatus = req ? (req[2] as RequirementStatus) : statusWordToRequirement(statusWord![2]);
      const title = cleanTitle(reqTitleRaw);
      const id = `R${String(blocks.length + 1).padStart(2, '0')}`;
      const category = categorize(title, status);
      const hoursMatch = category === 'TOTAL_HOURS' ? REQUIRED_HOURS_IN_TITLE.exec(title) : null;
      const block: RequirementBlock = {
        id,
        title,
        status,
        category,
        alternativeToPrevious: pendingOr,
        requiredHours: hoursMatch ? Number.parseFloat(hoursMatch[1]) : null,
        earnedHours: null,
        inProgressHours: null,
        needs: null,
        gpa: null,
        subRequirements: [],
        courseKeys: [],
        selectFrom: [],
        notFrom: [],
        notes: [],
        sourceLine: lineNo,
      };
      if (category === 'GPA') {
        const min = GPA_MIN_IN_TITLE.exec(title);
        if (min) block.notes.push(`Minimum GPA ${min[1] ?? min[2]}`);
      }
      blocks.push(block);
      current = block;
      currentSub = null;
      pendingOr = false;
      list = null;
      continue;
    }

    // "Finance Electives      Complete" indented under a block: an unnumbered sub-requirement.
    if (statusWord && current && reqIndent > 4) {
      const index = current.subRequirements.length + 1;
      const label = cleanTitle(statusWord[1]);
      const word = statusWordToRequirement(statusWord[2]);
      const entry: SubRequirement = {
        id: `${current.id}.${index}`,
        label,
        number: null,
        status: word === 'OK' ? 'COMPLETE' : word === 'IP' ? 'IN_PROGRESS' : 'INCOMPLETE',
        rawMarker: statusWord[2],
        alternativeToPrevious: pendingOr,
        needs: null,
        selectFrom: [],
        notFrom: [],
        courseKeys: [],
        earnedHours: null,
        inProgressHours: null,
        nupathCode: detectNupathCode(label, current.category === 'NUPATH' || current.category === 'UNIVERSITY'),
        notes: [],
        sourceLine: lineNo,
      };
      current.subRequirements.push(entry);
      currentSub = entry;
      pendingOr = false;
      list = null;
      continue;
    }

    if (/^\s*OR\s*$/i.test(raw)) {
      pendingOr = true;
      list = null;
      continue;
    }

    const course = parseCourseLine(raw);
    if (course) {
      courseLines += 1;
      list = null;
      if (!course.grade && !(course.termCode && /^(TR|TE|TRANS|AP)$/.test(course.termCode))) missingGradeLines += 1;
      const t = target();
      const key = `${course.courseCode}|${course.termCode ?? '-'}|${course.grade ?? '-'}`;
      let attempt = attempts.get(key);
      if (!attempt) {
        const cls = classifyAttempt(course.grade, course.flags, course.termCode);
        attempt = {
          key,
          courseCode: course.courseCode,
          subject: course.subject,
          number: course.number,
          title: course.title,
          term: course.termCode ? parseTerm(course.termCode) : null,
          credits: course.credits,
          grade: course.grade,
          status: cls.status,
          flags: [...course.flags],
          countsTowardEarned: cls.countsTowardEarned,
          countsTowardInProgress: cls.countsTowardInProgress,
          isTransfer: cls.isTransfer,
          nupath: [],
          appliedTo: [],
          sourceLines: [],
        };
        attempts.set(key, attempt);
      } else {
        for (const f of course.flags) if (!attempt.flags.includes(f)) attempt.flags.push(f);
        if (!attempt.title && course.title) attempt.title = course.title;
      }
      attempt.sourceLines.push(lineNo);
      if (t) {
        if (!attempt.appliedTo.includes(t.id)) attempt.appliedTo.push(t.id);
        if (!t.courseKeys.includes(key)) t.courseKeys.push(key);
        if (isSub(t) && t.nupathCode && !attempt.nupath.includes(t.nupathCode)) attempt.nupath.push(t.nupathCode);
      }
      continue;
    }

    const t = target();
    const listMatch = LIST_RE.exec(trimmed);
    if (listMatch && t) {
      if (listMatch[1].trim()) applyCounters(listMatch[1].toUpperCase(), t);
      const kind = listMatch[2].toUpperCase() === 'NOT FROM' ? 'not' : 'select';
      addPatterns(kind, t, listMatch[3]);
      list = { kind, target: t };
      continue;
    }

    if (t && applyCounters(upper, t)) {
      list = null;
      continue;
    }

    // Continuation of a SELECT FROM / NOT FROM list on the following indented line(s).
    if (list && /^[\sA-Z0-9X*@,;()\-–/&]+$/.test(upper)) {
      const patterns = parseCoursePatterns(trimmed);
      if (patterns.some((p) => p.kind !== 'TEXT')) {
        if (list.kind === 'select') list.target.selectFrom.push(...patterns);
        else list.target.notFrom.push(...patterns);
        continue;
      }
    }

    if (t) {
      if (DATA_LOOKING_RE.test(upper)) {
        unrecognized += 1;
        if (unrecognizedSamples.length < 3) unrecognizedSamples.push(trimmed.slice(0, 80));
      } else {
        addNote(t, trimmed);
      }
    }
  }

  // Concentrations and minors named only in requirement titles.
  for (const block of blocks) {
    if (block.category === 'CONCENTRATION') {
      const m = /^(.+?)\s+CONCENTRATION\b/i.exec(block.title) ?? /CONCENTRATION\s+(?:IN\s+)?(.+)$/i.exec(block.title);
      const name = m?.[1]?.trim();
      if (name && !acc.concentrations.some((c) => c.toUpperCase() === name.toUpperCase())) acc.concentrations.push(name);
    }
    if (block.category === 'MINOR') {
      const m = /^(.+?)\s+MINOR\b/i.exec(block.title) ?? /MINOR\s+(?:IN\s+)?(.+)$/i.exec(block.title);
      const name = m?.[1]?.trim();
      if (name && !acc.minors.some((c) => c.toUpperCase() === name.toUpperCase())) acc.minors.push(name);
    }
  }

  const totalsBlock = blocks.find((b) => b.category === 'TOTAL_HOURS') ?? null;
  const totals: DarsTotals = {
    blockId: totalsBlock?.id ?? null,
    requiredFromTitle: totalsBlock?.requiredHours ?? null,
    earned: totalsBlock?.earnedHours ?? null,
    inProgress: totalsBlock?.inProgressHours ?? null,
    needs: totalsBlock?.needs?.hours ?? null,
  };

  if (unrecognized > 0) {
    warnings.push(
      `${unrecognized} line(s) looked like course data but didn't match the DARS layout and were skipped (first: "${unrecognizedSamples[0]}").`,
    );
  }
  if (missingGradeLines > 0) warnings.push(`${missingGradeLines} course line(s) had no grade code; they were not counted as earned or in progress.`);

  const header: AuditHeader = {
    studentName: acc.studentName,
    programCode: acc.programCode,
    catalogYear: acc.catalogYear,
    college: acc.college,
    degree: acc.degree ?? acc.program,
    majors: acc.majors.length ? acc.majors : acc.program ? [acc.program] : [],
    concentrations: acc.concentrations,
    minors: acc.minors,
    expectedGraduation: parseExpectedGraduation(acc.graduation),
    preparedAt: acc.preparedAt,
    overallStatus,
    isSample: options.isSample ?? false,
  };

  const courses = [...attempts.values()].sort((a, b) => (a.term?.sortKey ?? 9999) - (b.term?.sortKey ?? 9999) || a.courseCode.localeCompare(b.courseCode));

  return {
    header,
    requirements: blocks,
    courses,
    totals,
    warnings,
    stats: {
      lines: lines.length,
      requirementBlocks: blocks.length,
      subRequirements: blocks.reduce((n, b) => n + b.subRequirements.length, 0),
      courseLines,
      uniqueCourses: attempts.size,
      unrecognizedLines: unrecognized,
    },
  };
}

export function needsSummaryText(needs: NeedsSummary | null): string | null {
  return needs ? needs.text : null;
}
