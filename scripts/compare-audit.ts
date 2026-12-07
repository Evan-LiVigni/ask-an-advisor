/**
 * Compare a degree audit with the course catalog and print what the student still needs and can take.
 * No server or API key needed.
 *
 *   npm run compare:audit                                   # the bundled sample audit
 *   npm run compare:audit -- ~/Downloads/audit.pdf
 *   npm run compare:audit -- audit.pdf --term "Fall 2027"   # in-progress courses count as finished by then
 *   npm run compare:audit -- audit.pdf --json comparison.json
 *
 * Uses the bundled catalog plus every catalog-data/imported-*.json from `npm run import:catalog`.
 * Output stays on your machine. Don't commit real audits or their output.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SAMPLE_AUDIT_TEXT, SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import { parseAuditText, parseDegreeAudit } from '../src/features/degree-audit/parser';
import { compareAuditToCatalog, formatComparisonReport } from '../src/features/degree-audit/catalog-comparison';
import { getCatalog } from '../src/shared/catalog/catalog-loader';
import type { ParsedDegreeAudit } from '../src/shared/types/audit';

function flag(args: string[], name: string): string | null {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && !['--json', '--term', '--limit'].includes(args[i - 1]));
  const jsonOut = flag(args, '--json');
  const limit = Number(flag(args, '--limit') ?? 20) || 20;

  let audit: ParsedDegreeAudit;
  let term = flag(args, '--term');
  if (file) {
    audit = (await parseDegreeAudit({ bytes: new Uint8Array(readFileSync(file)), fileName: path.basename(file) })).audit;
  } else {
    audit = parseAuditText(SAMPLE_AUDIT_TEXT, { isSample: true, fileName: 'sample (bundled)' });
    term ??= SAMPLE_STUDENT_CONTEXT.planningTerm;
  }

  const comparison = compareAuditToCatalog(audit, getCatalog(), { planningTerm: term });
  console.log(`\n${formatComparisonReport(comparison, limit)}\n`);
  if (jsonOut) {
    writeFileSync(jsonOut, JSON.stringify(comparison, null, 2));
    console.log(`Wrote the full comparison to ${jsonOut}\n`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
