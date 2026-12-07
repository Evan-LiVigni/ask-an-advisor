/**
 * Local first, live second. Every read checks the saved copies (store.ts); only when a school or
 * department is missing or older than TRANSFER_MAX_AGE_DAYS (default 120) does it ask NEU's site
 * (client.ts), then saves what came back. If the site can't be reached, an older saved copy is used
 * and the answer says how old it is.
 */
import type { EquivalencyRow, Institution, SchoolRecord } from '@/features/transfer-credit/types';
import { createTransferDbClient, forms, TRANSFER_DB_URL, TransferDbError, type TransferDbClient, type TransferDbProblem } from '@/features/transfer-credit/database/client';
import { parseCourseListings, parseDepartments, parseEquivalencyTable, parseInstitutions, selectedInstitution } from '@/features/transfer-credit/database/parse';
import { emptySchoolRecord, readInstitutionList, readSchoolRecord, writeInstitutionList, writeSchoolRecord, type StoreLocation } from '@/features/transfer-credit/database/store';

export interface LookupOptions {
  /** null = never ask the live site (offline mode, tests). */
  client: TransferDbClient | null;
  now: Date;
  /** Saved copies older than this many days are refreshed when the live site is available. */
  maxAgeDays: number;
  /** Where live results are saved: the cache while the app runs, the shared folder for the importer. */
  saveTo: StoreLocation;
  /** Live requests left for this question; shared across every lookup in one tool call. */
  budget: { remaining: number };
  signal?: AbortSignal;
}

export interface LookupProblem {
  problem: TransferDbProblem;
  message: string;
}

/** What a lookup used, so answers can say "checked live today" or "saved copy from Oct 2". */
export interface Provenance {
  readOn: string | null;
  live: boolean;
  stale: boolean;
}

let sharedClient: TransferDbClient | null = null;

/** One client (one request queue) for the whole server process, unless live lookups are turned off. */
export function serverLookupOptions(overrides: Partial<LookupOptions> = {}): LookupOptions {
  const liveOff = /^(0|off|false|no)$/i.test(process.env.TRANSFER_LIVE_LOOKUP?.trim() ?? '');
  if (!liveOff && !sharedClient) sharedClient = createTransferDbClient();
  const maxAge = Number.parseInt(process.env.TRANSFER_MAX_AGE_DAYS ?? '', 10);
  return {
    client: liveOff ? null : sharedClient,
    now: new Date(),
    maxAgeDays: Number.isFinite(maxAge) && maxAge > 0 ? maxAge : 120,
    saveTo: 'cache',
    budget: { remaining: 8 },
    ...overrides,
  };
}

/** Tests swap the live site for a fake one. */
export function setSharedTransferClient(client: TransferDbClient | null): void {
  sharedClient = client;
}

const today = (now: Date) => now.toISOString().slice(0, 10);

function isStale(readOn: string | null, opts: LookupOptions): boolean {
  if (!readOn) return true;
  const age = (opts.now.getTime() - new Date(`${readOn}T00:00:00Z`).getTime()) / 86_400_000;
  return age > opts.maxAgeDays;
}

function toProblem(error: unknown): LookupProblem {
  if (error instanceof TransferDbError) return { problem: error.problem, message: error.message };
  return { problem: 'UNEXPECTED_PAGE', message: error instanceof Error ? error.message : String(error) };
}

async function live(opts: LookupOptions, fields: Record<string, string>): Promise<string> {
  if (!opts.client) throw new TransferDbError('OFFLINE', 'Live lookups are turned off on this computer (TRANSFER_LIVE_LOOKUP=off).');
  if (opts.budget.remaining <= 0) throw new TransferDbError('OFFLINE', 'Reached the limit of live lookups for one question.');
  opts.budget.remaining -= 1;
  return opts.client.post(fields, opts.signal);
}

export interface InstitutionsResult {
  institutions: Institution[];
  provenance: Provenance;
  problem: LookupProblem | null;
}

export async function getInstitutions(opts: LookupOptions): Promise<InstitutionsResult> {
  const saved = readInstitutionList();
  const savedFresh = saved && !isStale(saved.retrieved, { ...opts, maxAgeDays: Math.max(opts.maxAgeDays, 30) });
  if (saved && (savedFresh || !opts.client)) {
    return { institutions: saved.institutions, provenance: { readOn: saved.retrieved, live: false, stale: !savedFresh }, problem: null };
  }
  try {
    const institutions = parseInstitutions(await live(opts, forms.institutions()));
    if (!institutions.length) throw new TransferDbError('UNEXPECTED_PAGE', "Northeastern's transfer database returned an empty institution list.");
    writeInstitutionList({ version: 1, source: TRANSFER_DB_URL, retrieved: today(opts.now), institutions }, opts.saveTo);
    return { institutions, provenance: { readOn: today(opts.now), live: true, stale: false }, problem: null };
  } catch (error) {
    if (saved) return { institutions: saved.institutions, provenance: { readOn: saved.retrieved, live: false, stale: true }, problem: toProblem(error) };
    return { institutions: [], provenance: { readOn: null, live: false, stale: true }, problem: toProblem(error) };
  }
}

export interface SchoolResult {
  record: SchoolRecord;
  provenance: Provenance;
  problem: LookupProblem | null;
}

/** The school's Department and Course lists (one request when they aren't saved yet). */
export async function getSchool(institution: Institution, opts: LookupOptions): Promise<SchoolResult> {
  const saved = readSchoolRecord(institution.code);
  const record = saved ?? emptySchoolRecord(institution.code, institution.name);
  if (record.listedOn && (!isStale(record.listedOn, opts) || !opts.client)) {
    return { record, provenance: { readOn: record.listedOn, live: false, stale: isStale(record.listedOn, opts) }, problem: null };
  }
  try {
    const html = await live(opts, forms.school(institution.code));
    const selected = selectedInstitution(html);
    if (selected && selected.code.trim() !== institution.code.trim()) {
      throw new TransferDbError('UNEXPECTED_PAGE', `Asked for ${institution.name} but the database answered about ${selected.name}.`);
    }
    const updated: SchoolRecord = { ...record, name: institution.name, listedOn: today(opts.now), departments: parseDepartments(html), courses: parseCourseListings(html) };
    writeSchoolRecord(updated, opts.saveTo);
    return { record: updated, provenance: { readOn: updated.listedOn, live: true, stale: false }, problem: null };
  } catch (error) {
    return { record, provenance: { readOn: record.listedOn, live: false, stale: true }, problem: toProblem(error) };
  }
}

export interface DepartmentResult {
  record: SchoolRecord;
  rows: EquivalencyRow[] | null;
  provenance: Provenance;
  problem: LookupProblem | null;
}

/** One department's rows (one request when they aren't saved yet). rows is null when nothing could be read. */
export async function getDepartment(record: SchoolRecord, department: string, opts: LookupOptions): Promise<DepartmentResult> {
  const readOn = record.departmentsRead[department] ?? null;
  const savedRows = readOn ? record.rows.filter((r) => r.department === department) : null;
  if (readOn && (!isStale(readOn, opts) || !opts.client)) {
    return { record, rows: savedRows, provenance: { readOn, live: false, stale: isStale(readOn, opts) }, problem: null };
  }
  try {
    const html = await live(opts, forms.department(record.code, department));
    const rows = parseEquivalencyTable(html, department) ?? [];
    const updated: SchoolRecord = {
      ...record,
      departmentsRead: { ...record.departmentsRead, [department]: today(opts.now) },
      rows: [...record.rows.filter((r) => r.department !== department), ...rows],
    };
    if (!updated.departments.length) updated.departments = parseDepartments(html);
    if (!updated.courses.length) updated.courses = parseCourseListings(html);
    writeSchoolRecord(updated, opts.saveTo);
    return { record: updated, rows, provenance: { readOn: today(opts.now), live: true, stale: false }, problem: null };
  } catch (error) {
    return { record, rows: savedRows, provenance: { readOn, live: false, stale: true }, problem: toProblem(error) };
  }
}

export interface DownloadProgress {
  done: number;
  total: number;
  department: string | null;
}

/** Reads every department of one school (the importer and the tab's "Save this school" button). */
export async function downloadSchool(
  institution: Institution,
  opts: LookupOptions,
  onProgress?: (p: DownloadProgress) => void,
): Promise<{ record: SchoolRecord; read: number; alreadySaved: number; remaining: number; problem: LookupProblem | null }> {
  const school = await getSchool(institution, opts);
  let record = school.record;
  if (school.problem && !record.listedOn) return { record, read: 0, alreadySaved: 0, remaining: 0, problem: school.problem };
  const departments = record.departments;
  let read = 0;
  let alreadySaved = 0;
  for (const [i, dept] of departments.entries()) {
    onProgress?.({ done: i, total: departments.length, department: dept });
    const before = record.departmentsRead[dept];
    const res = await getDepartment(record, dept, opts);
    record = res.record;
    if (res.problem) return { record, read, alreadySaved, remaining: departments.length - i, problem: res.problem };
    if (res.provenance.live) read += 1;
    else if (before) alreadySaved += 1;
  }
  onProgress?.({ done: departments.length, total: departments.length, department: null });
  return { record, read, alreadySaved, remaining: 0, problem: null };
}
