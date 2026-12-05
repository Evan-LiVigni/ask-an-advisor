/**
 * Opt-in AI-assisted reading for audit layouts the deterministic parser can't follow.
 *
 * Claude only re-types the export into canonical DARS lines; it never computes anything. Every
 * course line it returns must match a course code and its semester hours on a line of the
 * original export, and every other line's numbers and words must appear in the original.
 * Lines that fail are discarded, and the deterministic parser then reads what remains.
 * The text sent to the API is de-identified first (name, NUID, and emails removed).
 */
import type { AnthropicLike } from '@/shared/llm/llm';
import { parseCourseLine } from '@/shared/academic/courses';

export function deidentifyLines(lines: readonly string[]): string[] {
  return lines.map((line) =>
    line
      .replace(/\b(STUDENT(?:\s+NAME)?)\s*:\s*.*?(?=\s{2,}[A-Za-z][A-Za-z .()/]{1,28}:\s|$)/gi, '$1: [REDACTED]')
      .replace(/(?<!PROGRAM\s)\bNAME\s*:\s*.*?(?=\s{2,}[A-Za-z][A-Za-z .()/]{1,28}:\s|$)/gi, 'NAME: [REDACTED]')
      .replace(/\b((?:STUDENT\s+)?ID|NUID)\s*:\s*\S+/gi, '$1: [REDACTED]')
      .replace(/\b\d{9}\b/g, '[REDACTED-ID]')
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[REDACTED-EMAIL]'),
  );
}

const ASSIST_SYSTEM = `You convert a Northeastern University degree audit export (any layout) into canonical DARS text so a deterministic parser can read it. You are a transcriber, not an advisor.

Output only canonical lines inside <dars></dars>, using exactly these line types:
PROGRAM: <program name>    CATALOG YEAR: <year>    GRADUATION DATE: <as printed>
CONCENTRATION: <name>          (one line each)
<STATUS> <REQUIREMENT TITLE>   STATUS is OK, NO, IP, NA or OPT, at the left margin
   <MARK> <n>) <PART LABEL>    MARK is +, -, IP, OR or NA; number the parts from 1 within each requirement
      EARNED: <hours> HOURS
      IN-PROG <hours> HOURS
      NEEDS: <number> HOURS   or   NEEDS: <number> COURSES
      <x.xxx> GPA
      SELECT FROM: <course codes as printed>
      <TERM> <SUBJ####> <hours> <GRADE> <TITLE>      for example: FL25 FINA3303 4.00 A- INVESTMENTS

Rules:
- Copy course codes, semester hours, grades, terms, titles, and every number exactly as printed. Never compute, total, round, or infer a value.
- Statuses: complete or satisfied = OK (requirement) or + (part); not complete = NO or -; in progress = IP; optional or informational = OPT.
- Terms: FL24, SP25, S125 (Summer 1), S225 (Summer 2), or TR for transfer credit. Use IP or RG as the grade for in-progress or registered courses.
- Keep the total semester hours requirement, GPA lines, every NUpath attribute with its code in parentheses (for example "(EI)"), and every course line.
- Leave out anything you can't read with certainty, the legend, and any names or ID numbers.`;

const STRUCTURAL = new Set([
  'SELECT', 'FROM', 'NEEDS', 'EARNED', 'HOURS', 'HOUR', 'COURSE', 'COURSES', 'PROG', 'PROGRAM', 'CATALOG', 'YEAR', 'GRADUATION',
  'DATE', 'REQUIRED', 'CONCENTRATION', 'REQUIREMENT', 'REQUIREMENTS',
]);

const compact = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9.]/g, '');

/** Keeps only canonical lines whose content can be found in the original export. */
export function verifyCanonicalLines(canonical: readonly string[], original: readonly string[]): { kept: string[]; dropped: string[] } {
  const originalUpper = original.map((l) => l.toUpperCase());
  const originalCompact = originalUpper.map(compact);
  const allText = originalUpper.join(' ');
  const words = new Set(allText.split(/[^A-Z0-9]+/).filter((w) => w.length >= 3));
  const numbers = new Set((allText.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))));
  const kept: string[] = [];
  const dropped: string[] = [];

  for (const line of canonical) {
    const trimmed = line.trim();
    if (!trimmed) {
      kept.push(line);
      continue;
    }
    const course = parseCourseLine(line);
    if (course) {
      const code = compact(course.courseCode);
      const variants = [course.credits.toFixed(2), course.credits.toFixed(1), String(course.credits)];
      const ok = originalUpper.some(
        (ol, i) => originalCompact[i].includes(code) && variants.some((v) => new RegExp(`(^|[^0-9.])${v.replace('.', '\\.')}([^0-9]|$)`).test(ol)),
      );
      (ok ? kept : dropped).push(line);
      continue;
    }
    const lineNumbers = (trimmed.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
    const numbersOk = lineNumbers.every((n) => numbers.has(n));
    const lineWords = trimmed.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 4 && !STRUCTURAL.has(w) && !/^\d+$/.test(w));
    const wordsOk = lineWords.length === 0 || lineWords.filter((w) => words.has(w)).length / lineWords.length >= 0.6;
    (numbersOk && wordsOk ? kept : dropped).push(line);
  }
  return { kept, dropped };
}

export async function restructureWithClaude(
  lines: readonly string[],
  deps: { client: AnthropicLike; model: string; maxTokens?: number },
): Promise<{ lines: string[]; notes: string[] }> {
  const safe = deidentifyLines(lines);
  const numbered = safe.map((l, i) => `${String(i + 1).padStart(4, '0')}| ${l}`).join('\n').slice(0, 180_000);
  const stream = deps.client.messages.stream({
    model: deps.model,
    max_tokens: deps.maxTokens ?? 16000,
    system: ASSIST_SYSTEM,
    messages: [{ role: 'user', content: `<audit_export>\n${numbered}\n</audit_export>` }],
  });
  const message = await stream.finalMessage();
  const text = message.content
    .filter((b) => b.type === 'text')
    .map((b) => String(b.text ?? ''))
    .join('');
  const inner = /<dars>([\s\S]*?)<\/dars>/.exec(text)?.[1] ?? text;
  const canonical = inner.replace(/^\n+|\n+$/g, '').split('\n');
  const { kept, dropped } = verifyCanonicalLines(canonical, safe);
  const keptCount = kept.filter((l) => l.trim()).length;
  return {
    lines: kept,
    notes: [
      `AI-assisted reading: Claude re-typed this export into DARS layout. ${keptCount} line(s) were verified against the original export${dropped.length ? ` and ${dropped.length} unverifiable line(s) were discarded` : ''}.`,
    ],
  };
}
