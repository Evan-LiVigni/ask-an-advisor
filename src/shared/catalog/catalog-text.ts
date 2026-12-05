/**
 * Parses Northeastern catalog course-description pages (as text) into catalog records.
 *   FINA 2201. Financial Management. (4 Hours)
 *   …description…
 *   Prerequisite(s): ACCT 1201 with a minimum grade of D- or …
 *   Attribute(s): NUpath Societies/Institutions
 */
import type { NUpathCode } from '@/shared/types/audit';
import type { CatalogCourseRecord } from '@/shared/catalog/data/base-2026-27';

const TITLE = /^([A-Z]{2,4}) (\d{4}[A-Z]?)\. (.+?)\. \(([\d.,\s–-]+) Hours?\)$/;

const ATTRIBUTE_NAMES: ReadonlyArray<[RegExp, NUpathCode]> = [
  [/Natural\/Designed World/i, 'ND'],
  [/Creative Express\/Innov/i, 'EI'],
  [/Interpreting Culture/i, 'IC'],
  [/Formal\/Quant Reasoning/i, 'FQ'],
  [/Societies\/Institutions/i, 'SI'],
  [/Analyzing\/Using Data/i, 'AD'],
  [/Difference\/Diversity/i, 'DD'],
  [/Ethical Reasoning/i, 'ER'],
  [/1st Yr Writing/i, 'WF'],
  [/Adv Writ Dscpl/i, 'WD'],
  [/Writing Intensive/i, 'WI'],
  [/Integration Experience/i, 'EX'],
  [/Capstone Experience/i, 'CE'],
];

export function parseCatalogText(text: string, source: string): CatalogCourseRecord[] {
  const out: CatalogCourseRecord[] = [];
  let current: { code: string; title: string; hours: string; prereq: string[]; attrs: string[] } | null = null;
  let mode: 'prereq' | 'attr' | null = null;
  const finish = () => {
    if (!current) return;
    const attrText = current.attrs.join(' ');
    const nupath = ATTRIBUTE_NAMES.filter(([re]) => re.test(attrText)).map(([, code]) => code);
    out.push({
      code: current.code,
      title: current.title,
      hours: current.hours,
      prerequisites: current.prereq.length ? current.prereq.join(' ').replace(/\s+/g, ' ').trim() : null,
      ...(nupath.length ? { nupath } : {}),
      source,
    });
  };
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const title = TITLE.exec(line);
    if (title) {
      finish();
      current = { code: `${title[1]} ${title[2]}`, title: title[3], hours: title[4].replace(/\s/g, '').replace('–', '-'), prereq: [], attrs: [] };
      mode = null;
      continue;
    }
    if (!current) continue;
    if (!line) {
      mode = null;
      continue;
    }
    const prereq = /^Prerequisite\(s\):\s*(.*)$/i.exec(line);
    if (prereq) {
      current.prereq.push(prereq[1]);
      mode = 'prereq';
      continue;
    }
    const attr = /^Attribute\(s\):\s*(.*)$/i.exec(line);
    if (attr) {
      current.attrs.push(attr[1]);
      mode = 'attr';
      continue;
    }
    if (/^Corequisite\(s\):/i.test(line)) {
      mode = null;
      continue;
    }
    if (mode === 'prereq') current.prereq.push(line);
    else if (mode === 'attr') current.attrs.push(line);
  }
  finish();
  return out;
}
