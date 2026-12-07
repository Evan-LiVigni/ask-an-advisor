/**
 * The what-if audit (Change of major) in a signed-in student's account: it survives a restart,
 * stays owner-only, follows a newer copy of the same record, and is deleted with its audit.
 * Uses a throwaway database.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import { parseAuditText } from '../src/features/degree-audit/parser';
import { SAMPLE_WHAT_IF_TEXT } from '../src/features/change-major/sample-what-if';
import { clearWhatIf, getWhatIf, setWhatIf, type WhatIfOwner } from '../src/features/change-major/what-if-store';
import { closeDatabase } from '../src/features/auth/db';
import { deleteAllData, deleteAudit, openAudit, saveAudit, savedWhatIfs } from '../src/features/auth/saved-data';
import { runToolSync } from '../src/features/chat/tool-registry';
import { scanMessageForEscalations } from '../src/shared/escalations';
import { EMPTY_STUDENT_CONTEXT, type ParsedDegreeAudit } from '../src/shared/types/audit';
import { catalog, NOW, sampleAudit } from './helpers';

const dir = mkdtempSync(path.join(tmpdir(), 'aaa-whatif-'));
const file = path.join(dir, 'test.db');
const saved = { DATABASE_FILE: process.env.DATABASE_FILE, AUTH_SECRET: process.env.AUTH_SECRET };
const EVAN = 'evan@northeastern.edu';
const OTHER = 'someone.else@gmail.com';
const FILE_NAME = 'my-econ-what-if.pdf';

before(() => {
  process.env.DATABASE_FILE = file;
  process.env.AUTH_SECRET = 'test-secret-for-what-if-0123456789abcdef';
});
after(() => {
  closeDatabase();
  rmSync(dir, { recursive: true, force: true });
  process.env.DATABASE_FILE = saved.DATABASE_FILE;
  process.env.AUTH_SECRET = saved.AUTH_SECRET;
});

const whatIf = () => parseAuditText(SAMPLE_WHAT_IF_TEXT, { isSample: true });

/** What a server restart does: memory is gone, the database file stays. */
function restart(): void {
  const g = globalThis as Record<string, unknown>;
  delete g.__askAnAdvisorWhatIf;
  delete g.__askAnAdvisorWhatIfChecked;
  closeDatabase();
}

function upload(email: string, audit: ParsedDegreeAudit): { id: string; owner: WhatIfOwner } {
  const id = saveAudit(email, { audit, context: SAMPLE_STUDENT_CONTEXT, fileName: 'audit.pdf' });
  return { id, owner: { email, auditId: id } };
}

const toolCtx = (audit: ParsedDegreeAudit) => ({ audit, context: SAMPLE_STUDENT_CONTEXT, catalog, now: NOW });

test('a signed-in student keeps the what-if audit after a restart, and the chat tool sees it', () => {
  const { id, owner } = upload(EVAN, sampleAudit());
  const current = openAudit(EVAN, id)!.audit;
  assert.equal(setWhatIf(current, { audit: whatIf(), fileName: FILE_NAME, attachedAt: Date.now() }, owner), true, 'saved to the account');

  restart();
  const reopened = openAudit(EVAN, id)!.audit; // a brand-new object, like after a restart
  assert.equal(getWhatIf(reopened), null, 'nothing in memory yet');
  const back = getWhatIf(reopened, owner)!;
  assert.equal(back.fileName, FILE_NAME);
  assert.equal(back.audit.header.programCode, 'ECON-BS');
  assert.ok(back.savedId);

  const tool = runToolSync('compare_programs', {}, toolCtx(reopened));
  assert.equal(tool.ok, true);
  assert.equal((tool.result as Record<string, unknown>).what_if_loaded, true, 'once loaded for the session, the chat tool finds it');
});

test('signed out, the what-if audit is memory only', () => {
  const audit = sampleAudit();
  assert.equal(setWhatIf(audit, { audit: whatIf(), fileName: null, attachedAt: Date.now() }, null), false);
  assert.ok(getWhatIf(audit));
  restart();
  assert.equal(getWhatIf(audit), null);
});

test("another person never sees someone's saved what-if audit", () => {
  const { id } = upload(EVAN, sampleAudit());
  restart();
  const reopened = openAudit(EVAN, id)!.audit;
  assert.equal(getWhatIf(reopened, { email: OTHER, auditId: id }), null);
  assert.equal(savedWhatIfs(OTHER, id).length, 0);
  assert.equal(setWhatIf(sampleAudit(), { audit: whatIf(), fileName: null, attachedAt: Date.now() }, { email: OTHER, auditId: id }), false, "can't save onto someone else's audit");
});

test('a newer copy of the same record reuses the what-if audit; a different record does not', () => {
  const first = upload(EVAN, sampleAudit());
  setWhatIf(openAudit(EVAN, first.id)!.audit, { audit: whatIf(), fileName: FILE_NAME, attachedAt: Date.now() }, first.owner);

  const newer = sampleAudit();
  newer.header.preparedAt = '12/20/2026';
  const second = upload(EVAN, newer);
  assert.notEqual(second.id, first.id, 'saved as its own audit');
  restart();
  const reused = getWhatIf(openAudit(EVAN, second.id)!.audit, second.owner);
  assert.equal(reused?.fileName, FILE_NAME);

  const stranger = sampleAudit();
  stranger.header.preparedAt = '01/05/2027';
  stranger.courses = stranger.courses.map((c) => ({ ...c, term: c.term ? { ...c.term, label: `${c.term.label} (other)` } : c.term }));
  const third = upload(EVAN, stranger);
  restart();
  assert.equal(getWhatIf(openAudit(EVAN, third.id)!.audit, third.owner), null, "a what-if from another record isn't shown");
});

test('removing the what-if audit, its saved audit, or all saved data deletes it from the account', () => {
  deleteAllData(EVAN);
  const a = upload(EVAN, sampleAudit());
  const current = openAudit(EVAN, a.id)!.audit;
  setWhatIf(current, { audit: whatIf(), fileName: FILE_NAME, attachedAt: Date.now() }, a.owner);
  clearWhatIf(current, a.owner);
  restart();
  assert.equal(getWhatIf(openAudit(EVAN, a.id)!.audit, a.owner), null, 'removed');
  assert.equal(savedWhatIfs(EVAN, a.id).length, 0);

  setWhatIf(openAudit(EVAN, a.id)!.audit, { audit: whatIf(), fileName: FILE_NAME, attachedAt: Date.now() }, a.owner);
  assert.equal(savedWhatIfs(EVAN, a.id).length, 1);
  deleteAudit(EVAN, a.id);
  assert.equal(savedWhatIfs(EVAN, a.id).length, 0, 'deleted with its audit');

  const b = upload(EVAN, sampleAudit());
  setWhatIf(openAudit(EVAN, b.id)!.audit, { audit: whatIf(), fileName: FILE_NAME, attachedAt: Date.now() }, b.owner);
  deleteAllData(EVAN);
  assert.equal(savedWhatIfs(EVAN, null).length, 0, 'deleted with all saved data');
});

test('the database file holds no readable what-if audit or file name', () => {
  const { id, owner } = upload(EVAN, sampleAudit());
  setWhatIf(openAudit(EVAN, id)!.audit, { audit: whatIf(), fileName: FILE_NAME, attachedAt: Date.now() }, owner);
  closeDatabase();
  const bytes = [file, `${file}-wal`].map((f) => {
    try {
      return readFileSync(f).toString('latin1');
    } catch {
      return '';
    }
  }).join('');
  assert.ok(!bytes.includes(FILE_NAME));
  assert.ok(!bytes.includes('ECON-BS'));
  assert.ok(!bytes.includes('Economics'));
});

test('the change-of-major advisor flag fires for switching majors, not for audit or elective questions', () => {
  const ids = (m: string) => scanMessageForEscalations(m, { ...EMPTY_STUDENT_CONTEXT, coopTerms: [] }).map((f) => f.id);
  for (const m of ['Should I switch my major to economics?', 'I want to change programs', 'What would a different major mean for graduation?', 'Can you read my what-if audit?']) {
    assert.ok(ids(m).includes('CHANGE_OF_MAJOR'), m);
  }
  for (const m of ['Can I change my degree audit settings?', 'Can I switch the degree audit view to PDF?', 'What does a different major elective mean?']) {
    assert.ok(!ids(m).includes('CHANGE_OF_MAJOR'), m);
  }
});
