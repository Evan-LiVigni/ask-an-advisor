/**
 * Read a degree audit locally and print what the app would see. No server or API key needed.
 *
 *   npm run verify:parser                         # the bundled sample audit
 *   npm run verify:parser -- ~/Downloads/audit.pdf
 *   npm run verify:parser -- audit.pdf --lines    # also print the extracted text with line numbers
 *   npm run verify:parser -- audit.pdf --json advisor-context.json   # write the de-identified model view
 *
 * Output stays on your machine. Don't commit real audits (the .gitignore excludes /audits).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SAMPLE_AUDIT_TEXT } from '../src/features/degree-audit/sample-audit';
import { buildAdvisorContext } from '../src/features/chat/context';
import { parseAuditText, parseDegreeAudit } from '../src/features/degree-audit/parser';
import { describePattern } from '../src/shared/academic/patterns';
import { formatSh, prettyTitle } from '../src/shared/format';
import type { ParsedDegreeAudit } from '../src/shared/types/audit';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--json');
  const jsonIndex = args.indexOf('--json');
  const jsonOut = jsonIndex >= 0 ? args[jsonIndex + 1] : null;

  let audit: ParsedDegreeAudit;
  let lines: string[];
  if (file) {
    const bytes = new Uint8Array(readFileSync(file));
    const parsed = await parseDegreeAudit({ bytes, fileName: path.basename(file) });
    audit = parsed.audit;
    lines = parsed.lines;
  } else {
    audit = parseAuditText(SAMPLE_AUDIT_TEXT, { isSample: true, fileName: 'sample (bundled)' });
    lines = SAMPLE_AUDIT_TEXT.split('\n');
  }

  if (args.includes('--lines')) {
    lines.forEach((l, i) => console.log(`${String(i + 1).padStart(4)} | ${l}`));
    console.log('');
  }

  const r = audit.parseReport;
  const h = audit.header;
  const c = audit.credits;
  const mark = (p: boolean | null) => (p === true ? '✓' : p === false ? '!' : '–');
  console.log(`\n${r.fileName ?? 'audit'}  (${r.sourceFormat}, ${r.stats.lines} lines, read ${r.method.toLowerCase()})`);
  console.log(`Confidence: ${r.confidence}\n`);
  console.log(`Program        ${prettyTitle(h.degree ?? h.majors[0] ?? '—')}  [${h.programCode ?? '—'}, catalog ${h.catalogYear ?? '—'}]`);
  console.log(`Concentrations ${h.concentrations.map(prettyTitle).join(', ') || '—'}`);
  console.log(`Minors         ${h.minors.map(prettyTitle).join(', ') || '—'}`);
  console.log(`Graduation     ${h.expectedGraduation ? `${h.expectedGraduation.raw} (${h.expectedGraduation.status.toLowerCase()})` : '—'}`);
  console.log(`Standing       ${audit.classStanding.toLowerCase()}   GPA ${audit.gpa.cumulative?.toFixed(3) ?? '—'} (minimum ${audit.gpa.requiredMinimum.toFixed(3)})`);
  console.log(`\nSemester hours ${formatSh(c.earned)} earned + ${formatSh(c.inProgress)} in progress of ${formatSh(c.required)} required (${c.requiredSource === 'AUDIT' ? 'from audit' : 'DEFAULT 128 assumed'})`);
  console.log(`               ${formatSh(c.remainingAfterInProgress)} remaining after in-progress courses; ${formatSh(c.transferEarned)} SH are transfer/AP`);
  console.log(`\nNUpath         ${audit.nupath.map((n) => `${n.code}:${{ SATISFIED: '✓', IN_PROGRESS: '~', REMAINING: '✗', NOT_FOUND: '?' }[n.status]}`).join('  ')}`);

  console.log('\nRequirements');
  for (const b of audit.requirements) {
    console.log(`  ${b.status.padEnd(3)} ${b.id}  ${prettyTitle(b.title)}${b.needs ? `  (needs ${b.needs.text})` : ''}`);
    for (const s of b.subRequirements) {
      if (s.status === 'COMPLETE') continue;
      const opts = s.selectFrom.length ? `  from ${s.selectFrom.slice(0, 6).map(describePattern).join(', ')}${s.selectFrom.length > 6 ? ` +${s.selectFrom.length - 6}` : ''}` : '';
      console.log(`        ${s.status === 'IN_PROGRESS' ? 'IP' : '- '} ${s.id}  ${prettyTitle(s.label)}${s.needs ? `  needs ${s.needs.text}` : ''}${opts}`);
    }
  }

  console.log('\nReconciliation checks');
  for (const check of r.checks) console.log(`  ${mark(check.passed)} ${check.label}\n      ${check.detail}`);
  if (r.warnings.length) {
    console.log('\nWarnings');
    for (const w of r.warnings) console.log(`  ! ${w}`);
  }
  if (jsonOut) {
    writeFileSync(jsonOut, JSON.stringify(buildAdvisorContext(audit), null, 2));
    console.log(`\nWrote the de-identified advisor context (what the model sees) to ${jsonOut}`);
  }
  console.log('');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
