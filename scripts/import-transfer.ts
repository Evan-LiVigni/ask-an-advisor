/**
 * Download schools from Northeastern's public Transfer Equivalency Database into transfer-data/,
 * so the transfer tool works offline and the team shares one copy (commit the folder).
 *
 *   npm run import:transfer -- "Bunker Hill" "CUNY Baruch" AP IB     named schools
 *   npm run import:transfer -- --group cuny                           a named group (see schools.ts)
 *   npm run import:transfer -- --starter                              AP, IB and the groups (about 30 schools)
 *   npm run import:transfer -- --list                                 the institution list only
 *   npm run import:transfer -- --all --yes                            every school (many hours; safe to stop and rerun)
 *
 * Options: --max-age <days> re-reads departments saved more than that many days ago (default 120);
 * --refresh re-reads everything; --delay <ms> sets the pause between requests (default 1500);
 * --timeout <ms> sets how long to wait for one page (default 90000; big departments are slow).
 * Departments saved recently are skipped, so a stopped run picks up where it left off. The app also
 * looks schools up live while it runs; this just does it ahead of time. The "Transfer data" GitHub
 * workflow (.github/workflows/transfer-data.yml) runs --starter every month and commits the result.
 *
 * Exit codes: 0 done, 1 nothing could be read (no institution list), 2 some schools stopped early
 * (what was read is still saved).
 */
import { createTransferDbClient } from '../src/features/transfer-credit/database/client';
import { downloadSchool, getInstitutions, type LookupOptions } from '../src/features/transfer-credit/database/lookup';
import { findSchool, SCHOOL_GROUPS, schoolsInGroup } from '../src/features/transfer-credit/schools';
import type { Institution } from '../src/features/transfer-credit/types';

function flag(name: string): boolean {
  return process.argv.includes(name);
}

function option(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}

async function main(): Promise<void> {
  const delay = Number.parseInt(option('--delay') ?? '', 10);
  const maxAge = Number.parseInt(option('--max-age') ?? '', 10);
  const timeout = Number.parseInt(option('--timeout') ?? '', 10);
  const client = createTransferDbClient({
    minIntervalMs: Number.isFinite(delay) && delay >= 250 ? delay : 1500,
    timeoutMs: Number.isFinite(timeout) && timeout >= 5000 ? timeout : 90_000,
  });
  const opts: LookupOptions = {
    client,
    now: new Date(),
    maxAgeDays: flag('--refresh') ? 0 : Number.isFinite(maxAge) && maxAge >= 0 ? maxAge : 120,
    saveTo: 'data',
    budget: { remaining: Number.POSITIVE_INFINITY },
  };

  const list = await getInstitutions({ ...opts, maxAgeDays: flag('--refresh') || flag('--list') ? 0 : opts.maxAgeDays });
  if (!list.institutions.length) {
    console.error(`Couldn't read the institution list: ${list.problem?.message ?? 'unknown problem'}`);
    process.exit(1);
  }
  console.log(`Institution list: ${list.institutions.length} schools (${list.provenance.live ? 'read now' : `saved ${list.provenance.readOn}`}).`);
  if (flag('--list')) return;

  const wanted: Institution[] = [];
  const add = (i: Institution) => {
    if (!wanted.some((w) => w.code === i.code)) wanted.push(i);
  };
  if (flag('--all')) {
    if (!flag('--yes')) {
      console.error(`--all reads every department of ${list.institutions.length} schools, one request every ${Number.isFinite(delay) && delay >= 250 ? delay : 1500} ms: many hours. Add --yes to start; you can stop and rerun it.`);
      process.exit(1);
    }
    list.institutions.filter((i) => !/non-transferable|no transfer all courses/i.test(i.name)).forEach(add);
  }
  if (flag('--starter')) {
    for (const name of ['AP', 'IB']) {
      const f = findSchool(name, list.institutions);
      if (f.match) add(f.match);
    }
    for (const g of Object.keys(SCHOOL_GROUPS)) schoolsInGroup(g, list.institutions).forEach(add);
  }
  const group = option('--group');
  if (group) {
    const members = schoolsInGroup(group, list.institutions);
    if (!members.length) console.error(`No group named "${group}". Groups: ${Object.keys(SCHOOL_GROUPS).join(', ')}`);
    members.forEach(add);
  }
  const skipNext = new Set(['--group', '--delay', '--max-age', '--timeout']);
  const names = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !skipNext.has(all[i - 1] ?? ''));
  for (const name of names) {
    const f = findSchool(name, list.institutions);
    if (f.match) add(f.match);
    else console.error(`"${name}": ${f.candidates.length ? `did you mean ${f.candidates.map((c) => `"${c.name}"`).join(', ')}?` : 'not in the database.'}`);
  }
  if (!wanted.length) {
    console.error('Name schools to download, or use --starter, --group <name> or --list. See the comment at the top of scripts/import-transfer.ts.');
    process.exit(1);
  }

  let failures = 0;
  // A terminal gets a live progress line; logs (GitHub Actions) get one line per school.
  const live = Boolean(process.stdout.isTTY);
  for (const [n, institution] of wanted.entries()) {
    const label = `[${n + 1}/${wanted.length}] ${institution.name}`;
    const res = await downloadSchool(institution, opts, (p) => {
      if (live && p.department) process.stdout.write(`\r${label}: department ${p.done + 1} of ${p.total} (${p.department})        `);
    });
    if (live) process.stdout.write('\r');
    if (res.problem) {
      failures += 1;
      console.log(`${label}: stopped, ${res.problem.message} (${res.read} departments read, ${res.remaining} left; rerun to continue)`);
      if (res.problem.problem === 'BLOCKED') {
        console.log('The site turned requests away. Wait an hour or more, then rerun with a longer --delay.');
        break;
      }
      continue;
    }
    console.log(`${label}: ${res.record.departments.length} departments, ${res.record.rows.length} equivalencies (${res.read} read now, ${res.alreadySaved} already saved).`);
  }
  console.log(`Done. ${client.requestCount} requests. Files are in transfer-data/; commit them to share with the team.${failures ? ` ${failures} school(s) stopped early.` : ''}`);
  if (failures) process.exitCode = 2;
}

void main();
