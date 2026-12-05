/**
 * Turns an uploaded audit (PDF, HTML, or plain text) into an array of text lines that keep the
 * DARS column layout. Everything here runs in memory; nothing is written to disk.
 */
import type { AuditSourceFormat } from '@/shared/types/audit';

export interface ExtractedAudit {
  format: AuditSourceFormat;
  lines: string[];
}

export function detectFormat(bytes: Uint8Array, fileName?: string | null, mimeType?: string | null): AuditSourceFormat {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'PDF'; // %PDF
  const name = (fileName ?? '').toLowerCase();
  const mime = (mimeType ?? '').toLowerCase();
  if (name.endsWith('.pdf') || mime === 'application/pdf') return 'PDF';
  if (name.endsWith('.html') || name.endsWith('.htm') || mime.includes('html')) return 'HTML';
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 2048)).trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || /<(?:body|table|pre|div)[\s>]/.test(head)) return 'HTML';
  return 'TEXT';
}

/** Normalizes line endings, tabs, non-breaking and zero-width spaces; trims trailing whitespace. */
export function normalizeLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\t/g, '    ')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', middot: '·', bull: '•', copy: '©', reg: '®',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

const BLOCK_TAGS = 'address|article|aside|blockquote|caption|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|section|table|tbody|thead|tfoot|tr|ul';
const STATUS_WORDS: Record<string, string> = {
  ok: 'OK', complete: 'OK', completed: 'OK', satisfied: 'OK', no: 'NO', notcomplete: 'NO', incomplete: 'NO', notsatisfied: 'NO',
  ip: 'IP', inprogress: 'IP', na: 'NA', opt: 'OPT', optional: 'OPT',
};

/**
 * Dependency-free HTML → text for DARS/myPAWS HTML audits. Classic DARS HTML wraps the audit in
 * <pre>, so preformatted text is kept verbatim. Status icons rendered as <img alt="OK"> or as
 * status CSS classes become the equivalent OK / NO / IP token so the line parser can read them.
 */
export function htmlToText(html: string): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|head)\b[\s\S]*?<\/\1\s*>/gi, '');

  // Preserve <pre> blocks exactly, protected from tag/whitespace processing below.
  const preBlocks: string[] = [];
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_m, body: string) => {
    preBlocks.push(decodeEntities(body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')));
    return `\n\u0000PRE${preBlocks.length - 1}\u0000\n`;
  });

  s = s
    .replace(/<img\b[^>]*\balt\s*=\s*["']([^"']*)["'][^>]*>/gi, (_m, alt: string) => {
      const key = alt.toLowerCase().replace(/[^a-z]/g, '');
      return STATUS_WORDS[key] ? ` ${STATUS_WORDS[key]} ` : ` ${alt} `;
    })
    .replace(/<([a-z0-9]+)\b[^>]*\bclass\s*=\s*["'][^"']*\bstatus[-_ ]?(ok|no|ip|na|opt|complete|inprogress|incomplete|notcomplete)\b[^"']*["'][^>]*>/gi,
      (_m, tag: string, word: string) => `<${tag}> ${STATUS_WORDS[word.toLowerCase()] ?? ''} `)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, '  ')
    .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n')
    .replace(/<[^>]+>/g, '');

  s = decodeEntities(s)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');
  s = s.replace(/\u0000PRE(\d+)\u0000/g, (_m, i: string) => preBlocks[Number(i)] ?? '');
  return s.replace(/\n{3,}/g, '\n\n');
}

export interface PdfTextItem {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
}

/**
 * Rebuilds text lines from pdf.js text items. Items on the same baseline (within a tolerance)
 * form a line; horizontal gaps become spaces in proportion to the average character width, and
 * the left offset from the page's leftmost text becomes indentation. This keeps DARS columns
 * (term · course · hours · grade · title) and requirement indentation intact.
 */
export function pdfItemsToLines(items: readonly PdfTextItem[]): string[] {
  const usable = items.filter((it) => typeof it.str === 'string' && it.str.length > 0 && Array.isArray(it.transform));
  if (usable.length === 0) return [];

  const charWidths = usable
    .filter((it) => it.str.trim().length > 0 && (it.width ?? 0) > 0)
    .map((it) => (it.width as number) / it.str.length);
  const sorted = [...charWidths].sort((a, b) => a - b);
  const fontSizes = usable.map((it) => Math.hypot(it.transform[0], it.transform[1]) || 10);
  const medianFont = [...fontSizes].sort((a, b) => a - b)[Math.floor(fontSizes.length / 2)];
  const charWidth = sorted.length ? sorted[Math.floor(sorted.length / 2)] : medianFont * 0.5;
  const yTolerance = Math.max(1.5, medianFont * 0.35);
  const minX = Math.min(...usable.map((it) => it.transform[4]));

  type Row = { y: number; items: PdfTextItem[] };
  const rows: Row[] = [];
  for (const item of usable) {
    const y = item.transform[5];
    const row = rows.find((r) => Math.abs(r.y - y) <= yTolerance);
    if (row) row.items.push(item);
    else rows.push({ y, items: [item] });
  }
  rows.sort((a, b) => b.y - a.y);

  return rows.map((row) => {
    row.items.sort((a, b) => a.transform[4] - b.transform[4]);
    const first = row.items[0];
    let line = ' '.repeat(Math.max(0, Math.round((first.transform[4] - minX) / charWidth)));
    let cursor = first.transform[4];
    for (const item of row.items) {
      const x = item.transform[4];
      const gap = x - cursor;
      if (line.trim().length > 0 && gap > charWidth * 0.4) {
        line += ' '.repeat(Math.min(40, Math.max(1, Math.round(gap / charWidth))));
      }
      line += item.str;
      const w = item.width && item.width > 0 ? item.width : item.str.length * charWidth;
      cursor = x + w;
    }
    return line.replace(/\s+$/, '');
  });
}

/** Extracts layout-preserving lines from a PDF using pdf-parse (server only). */
export async function extractPdfLines(buffer: Buffer): Promise<string[]> {
  // Import the library file directly: pdf-parse's index.js runs a self-test that reads a sample
  // PDF from disk whenever it believes it is the entry module, which breaks inside Next.js.
  const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js');
  const pages: string[][] = [];
  await pdfParse(buffer, {
    pagerender: async (pageData) => {
      const content = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
      pages.push(pdfItemsToLines(content.items));
      return '';
    },
  });
  return pages.flatMap((page, i) => (i === 0 ? page : ['', ...page]));
}

export interface RawAuditInput {
  bytes: Uint8Array;
  fileName?: string | null;
  mimeType?: string | null;
}

export async function extractAuditText(input: RawAuditInput): Promise<ExtractedAudit> {
  const format = detectFormat(input.bytes, input.fileName, input.mimeType);
  if (format === 'PDF') {
    const lines = await extractPdfLines(Buffer.from(input.bytes));
    return { format, lines: normalizeLines(lines.join('\n')) };
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(input.bytes);
  if (format === 'HTML') return { format, lines: normalizeLines(htmlToText(text)) };
  return { format, lines: normalizeLines(text) };
}
