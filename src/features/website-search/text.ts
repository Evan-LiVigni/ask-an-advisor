/**
 * Word splitting for keyword search. The index builder and the live search must use the same
 * rules, so both import this file.
 */

const STOP_WORDS = new Set(
  (
    'a about after all also am an and any are as at be been before being but by can could did do does for from ' +
    'had has have how i if in into is it its just me more most my no not of on or our should so than that the their ' +
    'them then there these they this those to too was we were what when where which while who will with would you your'
  ).split(' '),
);

/** Light plural trimming so "credits" finds "credit" and "policies" finds "policy". */
function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(word)) return word;
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

/**
 * Lowercase words with common words removed. A course code like "FINA 3301" also yields the joined
 * token "fina3301", so a search for the code matches the code and not every page mentioning 3301.
 */
export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const next = words[i + 1] ?? '';
    if (/^[a-z]{2,4}$/.test(word) && /^\d{4}$/.test(next)) out.push(word + next);
    if (STOP_WORDS.has(word) || (word.length < 2 && !/\d/.test(word))) continue;
    out.push(stem(word));
  }
  return out;
}

export const countWords = (text: string): number => (text.match(/\S+/g) ?? []).length;

/** The site a page belongs to, for labels and boilerplate detection: "registrar.northeastern.edu". */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * How much to trust a page relative to others. Official policy sources rank above college pages,
 * which rank above news, events and fundraising pages that happen to use the same words.
 */
export function sourceWeight(url: string): number {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 1;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const p = u.pathname.toLowerCase();
  if (host === 'catalog.northeastern.edu') {
    if (p.startsWith('/undergraduate/academic-policies-procedures') || p.startsWith('/handbook')) return 1.35;
    return p.startsWith('/undergraduate') ? 1.25 : 1.1;
  }
  if (host === 'registrar.northeastern.edu') return 1.3;
  if (host === 'studentfinance.northeastern.edu' || host === 'international.northeastern.edu') return 1.15;
  if (/(^|\.)(damore-mckim|khoury|cos|cssh|camd|coe|bouve)\.northeastern\.edu$/.test(host)) return 1.1;
  if (/^(calendar|give|alumni|president|news)\./.test(host) || /\/(news|events?|stories)\//.test(p)) return 0.75;
  return 1;
}
