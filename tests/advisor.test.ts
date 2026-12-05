import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditEscalations, scanMessageForEscalations } from '../src/shared/escalations';
import { runAdvisorTurn } from '../src/features/chat/engine';
import { verifyAnswer } from '../src/features/chat/grounding';
import { buildAdvisorContext } from '../src/features/chat/context';
import type { AnthropicLike, LlmMessage, LlmStream } from '../src/shared/llm/llm';
import type { StreamEvent } from '../src/shared/types/chat';
import { SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import { catalog, NOW, sampleAudit } from './helpers';

test('escalation scanner', () => {
  const ids = (m: string) => scanMessageForEscalations(m, SAMPLE_STUDENT_CONTEXT).map((f) => f.id);
  assert.deepEqual(ids('Can I take 5 classes in Fall 2027?'), ['OVERLOAD']);
  assert.deepEqual(ids('Can I take a class during my co-op?'), ['COOP']);
  assert.deepEqual(ids('What does OPT mean on my audit?'), []);
  assert.ok(ids('Will my AP Calc credit transfer?').includes('TRANSFER_CREDIT'));
  const audit = auditEscalations(sampleAudit(), SAMPLE_STUDENT_CONTEXT, { firstTurn: true, message: 'hi' });
  assert.equal(audit[0].id, 'PETITION_EXCEPTION');
});

test('advisor context uses the brief schema and drops the student name', () => {
  const ctx = buildAdvisorContext(sampleAudit());
  assert.deepEqual(Object.keys(ctx).slice(0, 7), ['student_info', 'gpa_summary', 'credit_totals', 'nupath_status', 'major_requirements', 'general_electives', 'completed_courses']);
  assert.ok(!JSON.stringify(ctx).includes('JORDAN'));
  assert.equal(ctx.credit_totals.remaining, 40);
  assert.deepEqual(ctx.major_requirements.unfulfilled.map((b) => b.id), ['R05', 'R08', 'R09', 'R10']);
});

test('answer verification flags invented codes, figures, and citations', () => {
  const v = verifyAnswer('Take **FINA 4390** and **ACCT 9999**; you have 40 SH left, not 41 credits. See [§R09.3] and [§R99].', { audit: sampleAudit(), catalog, toolResults: [], userText: '' });
  assert.deepEqual(v.courseCodes.unverified, ['ACCT 9999']);
  assert.deepEqual(v.creditFigures.unverified, ['41 SH']);
  assert.deepEqual(v.citations.invalid, ['R99']);
  assert.equal(v.hasNextSteps, false);
});

function fakeStream(events: unknown[], final: LlmMessage): LlmStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e;
    },
    finalMessage: async () => final,
    abort() {},
  };
}
const textEvent = (text: string) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });

test('engine runs a tool round trip and verifies the answer', async () => {
  const bodies: Array<Record<string, any>> = [];
  const rounds = [
    fakeStream([textEvent('Let me check your totals.')], {
      stop_reason: 'tool_use',
      content: [
        { type: 'thinking', thinking: 'need totals', signature: 'sig' },
        { type: 'text', text: 'Let me check your totals.' },
        { type: 'tool_use', id: 'toolu_1', name: 'get_credit_summary', input: {} },
      ],
    }),
    fakeStream([textEvent('You have **40 SH** left [§R01].\n\n### Next steps\n- Plan Summer 2 2027.')], {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'You have **40 SH** left [§R01].\n\n### Next steps\n- Plan Summer 2 2027.' }],
    }),
  ];
  const client: AnthropicLike = {
    messages: {
      stream(body) {
        bodies.push(JSON.parse(JSON.stringify(body)));
        return rounds.shift()!;
      },
    },
  };
  const events: StreamEvent[] = [];
  for await (const e of runAdvisorTurn({
    turns: [{ role: 'user', content: 'How many credits do I have left?' }],
    audit: sampleAudit(),
    context: SAMPLE_STUDENT_CONTEXT,
    catalog,
    client,
    model: 'claude-opus-5-5',
    maxTokens: 4000,
    effort: 'medium',
    now: NOW,
  })) events.push(e);

  assert.deepEqual(events.map((e) => e.type), ['meta', 'escalation', 'text', 'tool_start', 'tool_end', 'text', 'verification', 'done']);
  const second = events.filter((e) => e.type === 'text')[1] as Extract<StreamEvent, { type: 'text' }>;
  assert.ok(second.delta.startsWith('\n\n'));
  const verification = events.find((e) => e.type === 'verification') as Extract<StreamEvent, { type: 'verification' }>;
  assert.deepEqual(verification.result.citations.invalid, []);
  assert.equal(verification.result.hasNextSteps, true);
  assert.equal(bodies[0].system[0].cache_control.type, 'ephemeral');
  assert.equal(bodies[0].output_config.effort, 'medium');
  assert.equal(bodies[1].messages[1].content[0].type, 'thinking');
  assert.equal(bodies[1].messages[2].content[0].tool_use_id, 'toolu_1');
  assert.ok(!bodies[0].system[0].text.includes('JORDAN'));
});
