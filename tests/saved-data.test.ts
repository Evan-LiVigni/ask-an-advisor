import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import { closeDatabase, db } from '../src/features/auth/db';
import {
  addMessage,
  chatTitle,
  createChat,
  deleteAllData,
  deleteAudit,
  deleteChat,
  getChat,
  latestAudit,
  listAudits,
  listChats,
  MAX_SAVED_AUDITS,
  openAudit,
  ownsChat,
  saveAudit,
  updateAuditContext,
} from '../src/features/auth/saved-data';
import { open, seal } from '../src/features/auth/vault';
import { AnswerRecorder, toUiMessages } from '../src/features/chat/transcript';
import { sampleAudit } from './helpers';

const dir = mkdtempSync(path.join(tmpdir(), 'aaa-db-'));
const file = path.join(dir, 'test.db');
const saved = { DATABASE_FILE: process.env.DATABASE_FILE, AUTH_SECRET: process.env.AUTH_SECRET };
const EVAN = 'Evan.LiVigni@northeastern.edu';
const OTHER = 'someone.else@gmail.com';

before(() => {
  process.env.DATABASE_FILE = file;
  process.env.AUTH_SECRET = 'test-secret-for-saved-data-0123456789';
});
after(() => {
  closeDatabase();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(dir, { recursive: true, force: true });
});

test('encryption: round trip, tamper check, wrong secret', () => {
  const sealed = seal('Can I take FINA 3301 next fall?');
  assert.ok(!sealed.includes('FINA'));
  assert.equal(open(sealed), 'Can I take FINA 3301 next fall?');
  const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
  assert.equal(open(tampered), null);
  process.env.AUTH_SECRET = 'a-different-secret-0123456789';
  assert.equal(open(sealed), null);
  process.env.AUTH_SECRET = 'test-secret-for-saved-data-0123456789';
});

test('audits: saved under the email, restored, deduplicated, owner-only', () => {
  const audit = sampleAudit();
  const id = saveAudit(EVAN, { audit, context: SAMPLE_STUDENT_CONTEXT, fileName: 'audit.pdf' }, 'Evan');
  assert.equal(saveAudit(EVAN.toUpperCase(), { audit, context: SAMPLE_STUDENT_CONTEXT, fileName: 'audit.pdf' }), id, 'same audit, same email in any case');
  const list = listAudits(EVAN, id);
  assert.equal(list.length, 1);
  assert.equal(list[0].active, true);
  assert.equal(list[0].fileName, 'audit.pdf');
  assert.match(list[0].label, /Business Administration/);

  const back = latestAudit(EVAN)!;
  assert.equal(back.id, id);
  assert.equal(back.audit.credits.required, audit.credits.required);

  updateAuditContext(EVAN, id, { ...SAMPLE_STUDENT_CONTEXT, planningTerm: 'Fall 2027' });
  assert.equal(openAudit(EVAN, id)!.context.planningTerm, 'Fall 2027');

  assert.equal(openAudit(OTHER, id), null, "another person can't open it");
  assert.equal(deleteAudit(OTHER, id), false, "or delete it");
  assert.equal(listAudits(OTHER).length, 0);
  assert.equal(latestAudit(OTHER), null);
});

test(`audits: only the newest ${MAX_SAVED_AUDITS} are kept`, () => {
  const base = sampleAudit();
  for (let i = 0; i < MAX_SAVED_AUDITS + 2; i += 1) {
    const audit = { ...base, credits: { ...base.credits, earned: (base.credits.earned ?? 0) + i + 1 } };
    saveAudit(EVAN, { audit, context: SAMPLE_STUDENT_CONTEXT, fileName: `audit-${i}.pdf` });
  }
  const list = listAudits(EVAN);
  assert.equal(list.length, MAX_SAVED_AUDITS);
  assert.equal(list[0].fileName, `audit-${MAX_SAVED_AUDITS + 1}.pdf`);
});

test('chats: running history per person, in order, owner-only', () => {
  const chat = createChat(EVAN, 'How many credits do I have left before I can graduate in May 2028?', null, 'Evan');
  assert.equal(chat.title, chatTitle('How many credits do I have left before I can graduate in May 2028?'));
  assert.ok(chat.title.length <= 61);
  assert.ok(addMessage(EVAN, chat.id, { role: 'user', content: 'How many credits do I have left?' }));
  assert.ok(addMessage(EVAN, chat.id, { role: 'assistant', content: 'You have 40 SH left [§R01].', tools: [{ label: 'Totaling credits', summary: '40 SH remaining', ok: true }] }));
  assert.ok(addMessage(EVAN, chat.id, { role: 'user', content: 'And NUpath?' }));

  const second = createChat(EVAN, 'Transfer credit for AP scores', null);
  addMessage(EVAN, second.id, { role: 'user', content: 'Transfer credit for AP scores' });

  const list = listChats(EVAN);
  assert.deepEqual(list.map((c) => c.id), [second.id, chat.id], 'most recently used first');
  assert.equal(list[1].messageCount, 3);

  const full = getChat(EVAN, chat.id)!;
  assert.deepEqual(full.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(full.messages[1].tools?.[0].summary, '40 SH remaining');

  assert.equal(getChat(OTHER, chat.id), null);
  assert.equal(ownsChat(OTHER, chat.id), false);
  assert.equal(addMessage(OTHER, chat.id, { role: 'user', content: 'sneaky' }), false);
  assert.equal(deleteChat(OTHER, chat.id), false);
  assert.equal(listChats(OTHER).length, 0);

  assert.ok(deleteChat(EVAN, second.id));
  assert.equal(listChats(EVAN).length, 1);
});

test('the database file holds no readable questions, answers or audits', () => {
  db().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const raw = readFileSync(file).toString('latin1').toLowerCase();
  assert.ok(raw.includes('evan.livigni@northeastern.edu'), 'emails are the plain-text key');
  for (const secret of ['how many credits', '40 sh left', 'business administration', 'fina 2201']) assert.ok(!raw.includes(secret), `found "${secret}"`);
});

test('delete my data removes everything for that person only', () => {
  const theirs = createChat(OTHER, 'Hi', null);
  deleteAllData(EVAN);
  assert.equal(listChats(EVAN).length, 0);
  assert.equal(listAudits(EVAN).length, 0);
  assert.equal(listChats(OTHER)[0].id, theirs.id);
});

test('answer recorder keeps what the chat showed, and saved chats reload the same', () => {
  const r = new AnswerRecorder();
  r.add({ type: 'tool_start', id: 't1', name: 'get_credit_summary', label: 'Totaling credits' });
  r.add({ type: 'tool_end', id: 't1', name: 'get_credit_summary', ok: true, summary: '40 SH remaining' });
  r.add({ type: 'text', delta: 'You have 40 SH ' });
  r.add({ type: 'text', delta: 'left [src:1].' });
  r.add({ type: 'sources', sources: [{ n: 1, id: 'x', title: 'Credit', url: 'https://registrar.northeastern.edu/', section: '', site: 'registrar.northeastern.edu', scraped: '2026-12-05' }] });
  r.add({ type: 'verification', result: { courseCodes: { checked: 0, unverified: [] }, creditFigures: { checked: 1, unverified: [] }, citations: { count: 0, invalid: [] }, sources: { count: 1, invalid: [] }, hasNextSteps: false } });
  const msg = r.result()!;
  assert.equal(msg.content, 'You have 40 SH left [src:1].');
  assert.equal(msg.tools![0].summary, '40 SH remaining');
  const ui = toUiMessages([{ role: 'user', content: 'Q', createdAt: '' }, { ...msg, createdAt: '' }], 'c1');
  assert.equal(ui[1].tools[0].done, true);
  assert.equal(ui[1].sources![0].url, 'https://registrar.northeastern.edu/');

  const empty = new AnswerRecorder();
  assert.equal(empty.result(), null);
  empty.stopped();
  assert.equal(empty.result()!.error, 'Stopped.');
});
