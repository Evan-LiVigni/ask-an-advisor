/**
 * Local copies of the transfer database, so lookups work offline and NEU's site is asked as little
 * as possible.
 *
 *   transfer-data/            written by `npm run import:transfer`; meant to be committed so the
 *                             whole team shares one download (TRANSFER_DATA_DIR overrides)
 *   .data/transfer-cache/     written by live lookups while the app runs; Git ignores .data/
 *                             (TRANSFER_CACHE_DIR overrides)
 *
 * Both hold the same files: institutions.json and schools/<code>.json. Reads merge the two and keep,
 * for each department, whichever copy was read from NEU most recently.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EquivalencyRow, InstitutionList, SchoolRecord } from '@/features/transfer-credit/types';
import { TRANSFER_DB_URL } from '@/features/transfer-credit/database/client';

export type StoreLocation = 'data' | 'cache';

export function storeDirs(): Record<StoreLocation, string> {
  const root = process.cwd();
  return {
    data: process.env.TRANSFER_DATA_DIR?.trim() || path.join(root, 'transfer-data'),
    cache: process.env.TRANSFER_CACHE_DIR?.trim() || path.join(root, '.data', 'transfer-cache'),
  };
}

const safeName = (code: string) => code.trim().replace(/[^A-Za-z0-9_-]/g, '_');

function readJson<T>(file: string): T | null {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;
  } catch {
    return null; // a half-written or hand-edited file must not take the advisor down
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 1)}\n`);
  renameSync(tmp, file);
}

export function readInstitutionList(): InstitutionList | null {
  const dirs = storeDirs();
  const lists = (['data', 'cache'] as const)
    .map((where) => readJson<InstitutionList>(path.join(dirs[where], 'institutions.json')))
    .filter((l): l is InstitutionList => Boolean(l && Array.isArray(l.institutions) && l.institutions.length));
  return lists.sort((a, b) => b.retrieved.localeCompare(a.retrieved))[0] ?? null;
}

export function writeInstitutionList(list: InstitutionList, where: StoreLocation): void {
  writeJson(path.join(storeDirs()[where], 'institutions.json'), list);
}

export function emptySchoolRecord(code: string, name: string): SchoolRecord {
  return { version: 1, code, name, source: TRANSFER_DB_URL, listedOn: null, departments: [], courses: [], departmentsRead: {}, rows: [] };
}

function isSchoolRecord(value: unknown): value is SchoolRecord {
  const v = value as SchoolRecord | null;
  return Boolean(v && typeof v.code === 'string' && Array.isArray(v.rows) && Array.isArray(v.departments) && v.departmentsRead && typeof v.departmentsRead === 'object');
}

/** Combines two copies of one school, keeping the newer listing and the newer copy of each department. */
export function mergeSchoolRecords(a: SchoolRecord | null, b: SchoolRecord | null): SchoolRecord | null {
  if (!a) return b;
  if (!b) return a;
  const newerList = (b.listedOn ?? '') > (a.listedOn ?? '') ? b : a;
  const departmentsRead: Record<string, string> = {};
  const rows: EquivalencyRow[] = [];
  const departments = new Set([...Object.keys(a.departmentsRead), ...Object.keys(b.departmentsRead)]);
  for (const dept of departments) {
    const da = a.departmentsRead[dept];
    const db = b.departmentsRead[dept];
    const pick = !da ? b : !db ? a : db > da ? b : a;
    departmentsRead[dept] = pick.departmentsRead[dept];
    rows.push(...pick.rows.filter((r) => r.department === dept));
  }
  return {
    ...newerList,
    name: newerList.name || a.name || b.name,
    departments: newerList.departments.length ? newerList.departments : a.departments.length ? a.departments : b.departments,
    courses: newerList.courses.length ? newerList.courses : a.courses.length ? a.courses : b.courses,
    departmentsRead,
    rows,
  };
}

export function readSchoolRecord(code: string): SchoolRecord | null {
  const dirs = storeDirs();
  const [data, cache] = (['data', 'cache'] as const).map((where) => {
    const value = readJson<unknown>(path.join(dirs[where], 'schools', `${safeName(code)}.json`));
    return isSchoolRecord(value) ? value : null;
  });
  return mergeSchoolRecords(data, cache);
}

export function writeSchoolRecord(record: SchoolRecord, where: StoreLocation): void {
  writeJson(path.join(storeDirs()[where], 'schools', `${safeName(record.code)}.json`), record);
}

/** Codes of every school saved on this computer (either folder). */
export function savedSchoolCodes(): string[] {
  const dirs = storeDirs();
  const codes = new Set<string>();
  for (const where of ['data', 'cache'] as const) {
    const dir = path.join(dirs[where], 'schools');
    if (!existsSync(dir)) continue;
    for (const file of readdirSafe(dir)) if (file.endsWith('.json')) codes.add(file.slice(0, -5));
  }
  return [...codes].sort();
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
