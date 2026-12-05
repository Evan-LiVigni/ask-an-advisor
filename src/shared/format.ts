/** Display helpers shared by the server (tool output) and the browser (dashboard). */

const KEEP_UPPER = new Set([
  'BSBA', 'BS', 'BA', 'BSIB', 'GPA', 'SH', 'II', 'III', 'IV', 'AP', 'IB', 'CS', 'DS', 'US', 'USA', 'MIS', 'B2B', 'AI', 'ESG',
  'NU', 'ND', 'EI', 'IC', 'FQ', 'SI', 'AD', 'DD', 'ER', 'WF', 'WD', 'WI', 'EX', 'CE', 'IP', 'OK', 'OPT', 'NA', 'RG', 'MS', 'MBA', 'CPS', 'EECE',
]);
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with', 'vs', 'via', 'from', 'into', 'per']);

function formatSegment(seg: string, wordIndex: number): string {
  if (seg === '-' || seg === '/') return seg;
  const m = /^([^A-Za-z0-9]*)([A-Za-z0-9&'.]+)([^A-Za-z0-9]*)$/.exec(seg);
  if (!m) return seg;
  const [, pre, core, post] = m;
  if (KEEP_UPPER.has(core.replace(/[.']/g, ''))) return pre + core + post;
  if (/\d/.test(core)) return pre + core + post;
  const lower = core.toLowerCase();
  if (wordIndex > 0 && SMALL_WORDS.has(lower) && !pre.includes('(')) return pre + lower + post;
  return pre + lower.charAt(0).toUpperCase() + lower.slice(1) + post;
}

/** DARS prints titles in capitals; "FINANCE ELECTIVES (NUPATH WI)" → "Finance Electives (NUpath WI)". */
export function prettyTitle(raw: string | null | undefined): string {
  if (!raw) return '';
  if (/[a-z]/.test(raw)) return raw;
  let index = 0;
  return raw
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s+$/.test(part)) return part;
      const i = index;
      index += 1;
      return part.split(/([-/])/).map((seg) => formatSegment(seg, i)).join('');
    })
    .join('')
    .replace(/\bNupath\b/g, 'NUpath')
    .replace(/\bD'amore-Mckim\b/gi, "D'Amore-McKim")
    .replace(/\bCo-Op\b/g, 'Co-op')
    .replace(/\bMckim\b/g, 'McKim');
}

/** 4 → "4", 4.5 → "4.5", 40.25 → "40.25". */
export function formatSh(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function monthYear(month: number | null, year: number | null): string | null {
  if (!year) return null;
  return month ? `${MONTH_NAMES[month - 1]} ${year}` : String(year);
}
