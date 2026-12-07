/**
 * Reads the HTML that Northeastern's Transfer Equivalency Database returns. Pure functions, no DOM,
 * so they run on the server, in the import script, and in tests alike.
 *
 * The page is one classic ASP form (TransferCreditEvaluatedStudent2.asp). Every response repeats
 * three <select> lists (FICE = institution, tseg = department, TransferCourse = course) and, once a
 * department is chosen, a results table:
 *
 *   Transfer Course(s) | NEU Course(s) | Effective Dates | NU Core | NUPath
 *   ACC101 and ACC102  | ACCT1201 - Financl Accounting & Reporting | Fall 2022 to the present |  |
 *   ECO201             | ECON1115 - Principles of Macroeconomics | Fall 2021 to the present | Social Sciences 1 | NUpath Analyzing/Using Data and NUpath Societies/Institutions
 *   Any 1 of the following: WORLD HIST: MOD, WORLD HISTORY | HIST1990 - Elective | . |  |
 */
import type { NUpathCode } from '@/shared/types/audit';
import { normalizeCourseCode } from '@/shared/academic/courses';
import { parseTerm } from '@/shared/academic/terms';
import type { EffectiveDates, EquivalencyRow, Institution, NeuEquivalent, TransferCourseListing } from '@/features/transfer-credit/types';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, name: string) => {
    const lower = name.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return ENTITIES[lower] ?? m;
  });
}

/** Tag-free, entity-decoded, whitespace-collapsed text. */
export function cellText(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** The firewall in front of the site answers blocked requests with this page instead of the form. */
export function isRejectedPage(html: string): boolean {
  return /The requested URL was rejected/i.test(html);
}

/** True when the response is the transfer credit form at all (not an error page or an unrelated site). */
export function isTransferCreditPage(html: string): boolean {
  return /name\s*=\s*['"]?SiteEntered/i.test(html) && /Transfer Credit/i.test(html);
}

interface SelectOption {
  value: string;
  text: string;
  selected: boolean;
}

function attr(tagAttrs: string, name: string): string | null {
  const m = new RegExp(String.raw`\b${name}\s*=\s*(?:'([^']*)'|"([^"]*)"|([^\s>]+))`, 'i').exec(tagAttrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

/** Options of the <select> with the given name, or null when the page has no such list. */
export function readSelect(html: string, name: string): SelectOption[] | null {
  const open = new RegExp(String.raw`<select\b[^>]*\bname\s*=\s*['"]?${name}['"]?[^>]*>`, 'i').exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  const end = html.slice(start).search(/<\/select>/i);
  const body = end === -1 ? html.slice(start) : html.slice(start, start + end);
  const out: SelectOption[] = [];
  const re = /<option\b([^>]*)>([\s\S]*?)(?=<option\b|<\/select>|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const value = decodeEntities(attr(m[1], 'value') ?? '').trim();
    const text = cellText(m[2].replace(/<\/option>[\s\S]*$/i, ''));
    out.push({ value, text, selected: /\bselected\b/i.test(m[1]) });
  }
  return out;
}

/** Every institution in the Institution list (2,700+ on the live site). */
export function parseInstitutions(html: string): Institution[] {
  return (readSelect(html, 'FICE') ?? []).filter((o) => o.value && o.text).map((o) => ({ code: o.value, name: o.text }));
}

/** The institution the response is about (the selected entry in the Institution list). */
export function selectedInstitution(html: string): Institution | null {
  const o = (readSelect(html, 'FICE') ?? []).find((x) => x.selected && x.value);
  return o ? { code: o.value, name: o.text } : null;
}

export function parseDepartments(html: string): string[] {
  return [...new Set((readSelect(html, 'tseg') ?? []).map((o) => o.value.trim()).filter(Boolean))];
}

/** "ECO201 - Macroeconomics" → { code: "ECO201", title: "Macroeconomics" }. The value attribute holds the code. */
export function parseCourseListings(html: string): TransferCourseListing[] {
  const out: TransferCourseListing[] = [];
  for (const o of readSelect(html, 'TransferCourse') ?? []) {
    if (!o.value) continue;
    const prefix = `${o.value} - `;
    const title = o.text.startsWith(prefix) ? o.text.slice(prefix.length).trim() : o.text.replace(/^.*? - /, '').trim();
    if (!out.some((c) => c.code === o.value)) out.push({ code: o.value, title: title && title !== o.value ? title : null });
  }
  return out;
}

const NUPATH_LABELS: ReadonlyArray<[RegExp, NUpathCode]> = [
  [/natural|designed/i, 'ND'],
  [/creative|innovat|express/i, 'EI'],
  [/interpret|cultur/i, 'IC'],
  [/formal|quant/i, 'FQ'],
  [/societ|institution/i, 'SI'],
  [/analyz|using data|\bdata\b/i, 'AD'],
  [/differen|divers/i, 'DD'],
  [/ethic/i, 'ER'],
  [/(?:1st|first)[- ]?(?:yr|year)?\s*writ/i, 'WF'],
  [/adv(?:anced|\.)?\s*writ|writ\w*\s+(?:in\s+the\s+)?disc/i, 'WD'],
  [/writ\w*[- ]intens/i, 'WI'],
  [/capstone/i, 'CE'],
  [/experien|integrat/i, 'EX'],
];

/** "NUpath Analyzing/Using Data and NUpath Societies/Institutions" → labels and codes. */
export function parseNupathCell(text: string): { codes: NUpathCode[]; labels: string[] } {
  const labels = text
    .split(/NU\s?path/i)
    .map((s) => s.replace(/^\s*:?\s*|\s*(?:\band\b)?\s*$/gi, '').trim())
    .filter(Boolean);
  const codes: NUpathCode[] = [];
  for (const label of labels) {
    const hit = NUPATH_LABELS.find(([re]) => re.test(label));
    if (hit && !codes.includes(hit[1])) codes.push(hit[1]);
  }
  return { codes, labels };
}

/** "Fall 2022 to the present" → { from: "Fall 2022", to: null, current: true }. */
export function parseEffectiveDates(text: string): EffectiveDates {
  const raw = text.trim();
  if (!raw || raw === '.') return { raw: raw || '.', from: null, to: null, current: true };
  const m = /^(.*?)\s+to\s+(.*)$/i.exec(raw);
  const label = (s: string) => parseTerm(s)?.label ?? s.trim();
  if (!m) return { raw, from: label(raw), to: null, current: true };
  const present = /present|current|now/i.test(m[2]);
  return { raw, from: label(m[1]), to: present ? null : label(m[2]), current: present };
}

/** One "ACCT1201 - Financl Accounting & Reporting" / "NO TRANSFER - " entry. */
export function parseNeuEntry(text: string): NeuEquivalent | null {
  const raw = text.replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  if (/^NO\b/i.test(raw)) return { code: null, title: raw.replace(/\s*-\s*$/, '').trim(), elective: false, noCredit: true, raw };
  const m = /^([A-Za-z]{2,4})\s*(\d{4}[A-Za-z]?)\s*(?:-\s*(.*))?$/.exec(raw);
  if (!m) return { code: null, title: raw, elective: /elective/i.test(raw), noCredit: false, raw };
  const code = normalizeCourseCode(`${m[1]} ${m[2]}`);
  const title = (m[3] ?? '').trim() || null;
  const elective = /^\d990/.test(m[2]) || /\belective\b/i.test(title ?? '');
  return { code, title, elective, noCredit: false, raw };
}

function boldTexts(html: string): string[] {
  const out: string[] = [];
  const re = /<b\b[^>]*>([\s\S]*?)<\/b>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const t = cellText(m[1]);
    if (t) out.push(t);
  }
  return out;
}

function cells(rowHtml: string): string[] {
  const out: string[] = [];
  const re = /<td\b[^>]*>([\s\S]*?)(?=<td\b|<\/tr>|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rowHtml)) !== null) out.push(m[1].replace(/<\/td>\s*$/i, ''));
  return out;
}

/** The results table, or null when the response has none (no department chosen, or nothing on file). */
export function parseEquivalencyTable(html: string, department: string): EquivalencyRow[] | null {
  const header = html.search(/Transfer Course\(s\)/i);
  if (header === -1) return null;
  const tableStart = html.slice(0, header).search(/<table\b[^>]*>(?![\s\S]*<table\b)/i);
  const tableEnd = html.slice(header).search(/<\/table>/i);
  const table = html.slice(tableStart === -1 ? header : tableStart, tableEnd === -1 ? undefined : header + tableEnd);
  const rows: EquivalencyRow[] = [];
  for (const rowHtml of table.split(/<tr\b/i).slice(1)) {
    const c = cells(rowHtml);
    if (c.length < 2 || /Transfer Course\(s\)/i.test(c[0])) continue;
    const transferHtml = c[0];
    const anyOf = /Any\s+1\s+of\s+the\s+following/i.test(transferHtml);
    let transferCourses = boldTexts(transferHtml);
    if (!transferCourses.length) transferCourses = cellText(transferHtml).replace(/Any\s+1\s+of\s+the\s+following:?/i, '').split(/\s+and\s+/i).map((s) => s.trim()).filter(Boolean);
    const neu = c[1]
      .split(/<i>\s*and\s*<\/i>/i)
      .map((part) => parseNeuEntry(cellText(part)))
      .filter((e): e is NeuEquivalent => e !== null);
    if (!transferCourses.length || !neu.length) continue;
    const nupath = parseNupathCell(cellText(c[4] ?? ''));
    rows.push({
      department,
      transferCourses: [...new Set(transferCourses)],
      transferMode: anyOf ? 'ANY' : 'ALL',
      neu,
      effective: parseEffectiveDates(cellText(c[2] ?? '')),
      nuCore: boldTexts(c[3] ?? '').length ? boldTexts(c[3] ?? '') : cellText(c[3] ?? '') ? [cellText(c[3] ?? '')] : [],
      nupath: nupath.codes,
      nupathLabels: nupath.labels,
    });
  }
  return rows;
}
