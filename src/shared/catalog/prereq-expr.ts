/**
 * Catalog prerequisite expressions.
 *
 * Northeastern course descriptions print prerequisites like
 *   "CS 2000 with a minimum grade of D- or FINA 4335 with a minimum grade of D- ; (FINA 3301 … or FINA 3303 … )"
 * ";" joins groups that are all required and binds loosest, so "A or B ; (C or D)" means
 * (A or B) and (C or D). "or" joins alternatives; "and" binds tightest. "(may be taken
 * concurrently)" allows the same term. Text that isn't a course (standing, permission) becomes
 * a manual-check clause instead of being guessed at.
 */
import { meetsMinimumGrade } from '@/shared/academic/courses';

export type PrereqNode =
  | { kind: 'course'; code: string; minGrade: string | null; concurrent: boolean }
  | { kind: 'all'; items: PrereqNode[] }
  | { kind: 'any'; items: PrereqNode[] }
  | { kind: 'text'; text: string };

type Token =
  | { t: '(' | ')' | ';' | 'or' | 'and' }
  | { t: 'course'; code: string; minGrade: string | null; concurrent: boolean }
  | { t: 'text'; text: string };

const COURSE_TOKEN = /([A-Z]{2,4})\s(\d{4}|\d{3}[A-Z]|\d{2}[A-Z]{2})(\s*\(may be taken concurrently\))?(?:\s*with a minimum grade of\s*([A-F][+-]?))?/y;
const WORD_TOKEN = /(or|and)(?![A-Za-z])/iy;

export function tokenizePrereq(input: string): Token[] {
  const s = input.replace(/^\s*Prerequisite(?:\(s\)|s)?:\s*/i, '').trim();
  const tokens: Token[] = [];
  let text = '';
  const flush = () => {
    const t = text.trim().replace(/^[,.]+|[,.]+$/g, '').trim();
    if (t) tokens.push({ t: 'text', text: t });
    text = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '(' || ch === ')' || ch === ';') {
      flush();
      tokens.push({ t: ch });
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      if (text) text += ch;
      i += 1;
      continue;
    }
    COURSE_TOKEN.lastIndex = i;
    const course = COURSE_TOKEN.exec(s);
    if (course) {
      flush();
      tokens.push({ t: 'course', code: `${course[1]} ${course[2]}`, minGrade: course[4] ?? null, concurrent: Boolean(course[3]) });
      i = COURSE_TOKEN.lastIndex;
      continue;
    }
    if (i === 0 || /[\s()]/.test(s[i - 1])) {
      WORD_TOKEN.lastIndex = i;
      const word = WORD_TOKEN.exec(s);
      if (word) {
        flush();
        tokens.push({ t: word[1].toLowerCase() as 'or' | 'and' });
        i = WORD_TOKEN.lastIndex;
        continue;
      }
    }
    text += ch;
    i += 1;
  }
  flush();
  return tokens;
}

function group(kind: 'all' | 'any', items: PrereqNode[]): PrereqNode {
  const flat: PrereqNode[] = [];
  for (const item of items) {
    if (item.kind === 'text' && !item.text) continue;
    if (item.kind === kind) flat.push(...item.items);
    else flat.push(item);
  }
  if (flat.length === 0) return { kind: 'text', text: '' };
  return flat.length === 1 ? flat[0] : { kind, items: flat };
}

export function parsePrereqExpression(input: string | null | undefined): PrereqNode | null {
  if (!input || !input.trim()) return null;
  const tokens = tokenizePrereq(input);
  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];

  const parseAtom = (): PrereqNode => {
    const tok = peek();
    if (!tok) return { kind: 'text', text: '' };
    pos += 1;
    if (tok.t === '(') {
      const node = parseExpr();
      if (peek()?.t === ')') pos += 1;
      return node;
    }
    if (tok.t === 'course') return { kind: 'course', code: tok.code, minGrade: tok.minGrade, concurrent: tok.concurrent };
    if (tok.t === 'text') return { kind: 'text', text: tok.text };
    return { kind: 'text', text: '' };
  };
  const parseAnd = (): PrereqNode => {
    const items = [parseAtom()];
    while (peek()?.t === 'and') {
      pos += 1;
      items.push(parseAtom());
    }
    return group('all', items);
  };
  const parseOr = (): PrereqNode => {
    const items = [parseAnd()];
    while (peek()?.t === 'or') {
      pos += 1;
      items.push(parseAnd());
    }
    return group('any', items);
  };
  function parseExpr(): PrereqNode {
    const items = [parseOr()];
    while (peek()?.t === ';') {
      pos += 1;
      const next = peek();
      if (!next || next.t === ')') break;
      items.push(parseOr());
    }
    return group('all', items);
  }

  const parts = [parseExpr()];
  while (pos < tokens.length) {
    if (peek()?.t === ')' || peek()?.t === ';') {
      pos += 1;
      continue;
    }
    parts.push(parseExpr());
  }
  const root = group('all', parts);
  return root.kind === 'text' && !root.text ? null : root;
}

function wrap(node: PrereqNode): string {
  return node.kind === 'all' || node.kind === 'any' ? `(${describeNode(node)})` : describeNode(node);
}

/** "(CS 2000 OR DS 2000) AND (FINA 3301 OR FINA 3303)". */
export function describeNode(node: PrereqNode): string {
  switch (node.kind) {
    case 'course':
      return `${node.code}${node.concurrent ? ' (may be concurrent)' : ''}`;
    case 'text':
      return node.text;
    case 'all':
      return node.items.map(wrap).join(' AND ');
    case 'any':
      return node.items.map(wrap).join(' OR ');
  }
}

export type PrereqRecordStatus = 'completed' | 'in_progress' | 'planned';

export interface PrereqRecord {
  code: string;
  grade: string | null;
  status: PrereqRecordStatus;
  termLabel: string | null;
  sortKey: number | null;
  source: 'audit' | 'student_listed' | 'plan';
}

export type LeafOutcome = 'MET' | 'MET_PENDING' | 'MET_CONCURRENT' | 'MET_IF_PLANNED' | 'MANUAL' | 'GRADE_TOO_LOW' | 'MISSING';

const SCORE: Record<LeafOutcome, number> = { MET: 5, MET_PENDING: 4, MET_CONCURRENT: 3, MET_IF_PLANNED: 3, MANUAL: 2, GRADE_TOO_LOW: 0, MISSING: 0 };

export interface EvaluatedNode {
  kind: PrereqNode['kind'];
  score: number;
  outcome?: LeafOutcome;
  code?: string;
  minGrade?: string | null;
  text?: string;
  note?: string;
  satisfiedBy?: { code: string; grade: string | null; term: string | null; status: PrereqRecordStatus; source: PrereqRecord['source'] };
  items?: EvaluatedNode[];
}

function evaluateLeaf(node: Extract<PrereqNode, { kind: 'course' }>, records: readonly PrereqRecord[], target: number | null): EvaluatedNode {
  let best: EvaluatedNode = { kind: 'course', code: node.code, minGrade: node.minGrade, outcome: 'MISSING', score: 0 };
  for (const r of records) {
    if (r.code !== node.code) continue;
    let outcome: LeafOutcome;
    let note: string | undefined;
    if (r.status === 'completed') {
      const meets = meetsMinimumGrade(r.grade, node.minGrade);
      if (meets === true) outcome = 'MET';
      else if (meets === null) {
        outcome = 'MET';
        note = `${r.grade ?? 'This'} grade can't be compared with a letter minimum; transfer and pass grades normally count, but confirm in Banner.`;
      } else {
        outcome = 'GRADE_TOO_LOW';
        note = `Earned ${r.grade ?? 'no grade'}; the catalog requires ${node.minGrade ?? 'a passing grade'} or better.`;
      }
    } else if (r.status === 'in_progress') {
      const sameOrLater = target !== null && r.sortKey !== null && r.sortKey >= target - 1e-9;
      if (!sameOrLater) {
        outcome = 'MET_PENDING';
        note = `In progress (${r.termLabel ?? 'current term'}); counts once a final grade of ${node.minGrade ?? 'passing'} or better posts.`;
      } else if (node.concurrent) {
        outcome = 'MET_CONCURRENT';
        note = 'The catalog allows taking it in the same term.';
      } else {
        outcome = 'MISSING';
        note = `In progress in ${r.termLabel ?? 'the same term'}, which isn't before the planned term.`;
      }
    } else if (target !== null && r.sortKey !== null) {
      if (r.sortKey < target - 1e-9) outcome = 'MET_IF_PLANNED';
      else if (Math.abs(r.sortKey - target) < 1e-9 && node.concurrent) outcome = 'MET_CONCURRENT';
      else {
        outcome = 'MISSING';
        note = `Planned for ${r.termLabel ?? 'a later term'}, which isn't before the target term.`;
      }
    } else {
      outcome = 'MET_IF_PLANNED';
    }
    if (outcome === 'MET_IF_PLANNED' || (outcome === 'MET_CONCURRENT' && r.status === 'planned')) {
      note = r.source === 'student_listed' ? 'You listed this course, but it is not on your audit; it counts only as a plan.' : `Planned for ${r.termLabel ?? 'an earlier term'}.`;
    }
    const candidate: EvaluatedNode = {
      kind: 'course',
      code: node.code,
      minGrade: node.minGrade,
      outcome,
      score: SCORE[outcome],
      note,
      satisfiedBy: SCORE[outcome] >= 3 ? { code: r.code, grade: r.grade, term: r.termLabel, status: r.status, source: r.source } : undefined,
    };
    if (candidate.score > best.score || (candidate.score === best.score && !best.note && candidate.note)) best = candidate;
  }
  return best;
}

export function evaluatePrereqs(node: PrereqNode, records: readonly PrereqRecord[], targetSortKey: number | null): EvaluatedNode {
  switch (node.kind) {
    case 'text':
      return { kind: 'text', score: SCORE.MANUAL, outcome: 'MANUAL', text: node.text };
    case 'course':
      return evaluateLeaf(node, records, targetSortKey);
    case 'all': {
      const items = node.items.map((n) => evaluatePrereqs(n, records, targetSortKey));
      return { kind: 'all', score: Math.min(...items.map((i) => i.score)), items };
    }
    case 'any': {
      const items = node.items.map((n) => evaluatePrereqs(n, records, targetSortKey));
      return { kind: 'any', score: Math.max(...items.map((i) => i.score)), items };
    }
  }
}

export type PrereqStatus = 'SATISFIED' | 'SATISFIED_PENDING_IN_PROGRESS' | 'SATISFIED_IF_PLANNED' | 'NEEDS_MANUAL_CHECK' | 'NOT_SATISFIED';

export function statusFromScore(score: number): PrereqStatus {
  if (score >= 5) return 'SATISFIED';
  if (score >= 4) return 'SATISFIED_PENDING_IN_PROGRESS';
  if (score >= 3) return 'SATISFIED_IF_PLANNED';
  if (score >= 2) return 'NEEDS_MANUAL_CHECK';
  return 'NOT_SATISFIED';
}

function alternative(e: EvaluatedNode): string {
  if (e.kind === 'course') return e.code ?? '';
  if (e.kind === 'text') return e.text ?? '';
  const parts = (e.items ?? []).map(alternative);
  return e.kind === 'all' ? parts.join(' + ') : `(${parts.join(' or ')})`;
}

/** What still has to happen, in plain words: ["One of: CS 2000 | DS 2000 | MKTG 2601"]. */
export function unmetRequirements(e: EvaluatedNode): string[] {
  if (e.score >= 3) return [];
  if (e.kind === 'course') return [e.outcome === 'GRADE_TOO_LOW' ? `${e.code} (grade below ${e.minGrade ?? 'the minimum'})` : e.code ?? ''];
  if (e.kind === 'text') return [`Confirm: ${e.text}`];
  if (e.kind === 'all') return (e.items ?? []).flatMap(unmetRequirements);
  return [`One of: ${(e.items ?? []).map(alternative).join(' | ')}`];
}
