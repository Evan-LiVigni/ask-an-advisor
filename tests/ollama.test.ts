import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOllamaClient, toOllamaRequest } from '../src/shared/llm/ollama';
import { friendlyError, runAdvisorTurn } from '../src/features/chat/engine';
import { SAMPLE_STUDENT_CONTEXT } from '../src/features/degree-audit/sample-audit';
import type { StreamEvent } from '../src/shared/types/chat';
import { catalog, NOW, sampleAudit } from './helpers';

function ndjson(chunks: unknown[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      // Split one line across two reads to exercise the line buffer.
      const text = chunks.map((x) => JSON.stringify(x)).join('\n') + '\n';
      const mid = Math.floor(text.length / 2);
      c.enqueue(enc.encode(text.slice(0, mid)));
      c.enqueue(enc.encode(text.slice(mid)));
      c.close();
    },
  });
  return new Response(body, { status: 200 });
}

test('Anthropic-shaped request translates to Ollama /api/chat', () => {
  const req = toOllamaRequest(
    {
      model: 'qwen3:8b',
      max_tokens: 4096,
      system: [{ type: 'text', text: 'stable', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'turn' }],
      tools: [{ name: 'get_credit_summary', description: 'totals', input_schema: { type: 'object', properties: {} } }],
      messages: [
        { role: 'user', content: 'How many credits?' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Checking.' }, { type: 'tool_use', id: 't1', name: 'get_credit_summary', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"earned_sh":72}' }] },
      ],
      output_config: { effort: 'low' },
    },
    32768,
  );
  assert.deepEqual(req.messages[0], { role: 'system', content: 'stable\n\nturn' });
  assert.deepEqual(req.messages[2], { role: 'assistant', content: 'Checking.', tool_calls: [{ function: { name: 'get_credit_summary', arguments: {} } }] });
  assert.deepEqual(req.messages[3], { role: 'tool', tool_name: 'get_credit_summary', content: '{"earned_sh":72}' });
  assert.equal(req.messages.length, 4);
  assert.equal(req.tools?.[0].function.name, 'get_credit_summary');
  assert.deepEqual(req.options, { num_ctx: 32768, num_predict: 4096 });
});

test('a full advisor turn runs through Ollama with a tool round trip', async () => {
  const requests: any[] = [];
  const replies = [
    ndjson([
      { message: { role: 'assistant', content: 'Let me check. ' }, done: false },
      { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'get_credit_summary', arguments: {} } }] }, done: false },
      { message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' },
    ]),
    ndjson([
      { message: { role: 'assistant', content: 'You have 40 SH left [§R01].\n\n### Next steps\n- Plan Summer 2 2027.' }, done: false },
      { message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' },
    ]),
  ];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return replies.shift()!;
  }) as unknown as typeof fetch;
  const client = createOllamaClient({ baseUrl: 'http://localhost:11434', numCtx: 32768, fetchImpl });

  const events: StreamEvent[] = [];
  for await (const e of runAdvisorTurn({
    turns: [{ role: 'user', content: 'How many credits do I have left?' }],
    audit: sampleAudit(), context: SAMPLE_STUDENT_CONTEXT, catalog, client, model: 'qwen3:8b', maxTokens: 4096, effort: null, now: NOW,
  })) events.push(e);

  assert.deepEqual(events.map((e) => e.type), ['meta', 'escalation', 'text', 'tool_start', 'tool_end', 'text', 'verification', 'done']);
  const end = events.find((e) => e.type === 'tool_end') as Extract<StreamEvent, { type: 'tool_end' }>;
  assert.equal(end.ok, true);
  const second = requests[1];
  assert.equal(second.messages.at(-1).role, 'tool');
  assert.match(second.messages.at(-1).content, /"remaining_after_in_progress_sh":40/);
  assert.ok(!JSON.stringify(requests[0]).includes('JORDAN'));
  const v = events.find((e) => e.type === 'verification') as Extract<StreamEvent, { type: 'verification' }>;
  assert.deepEqual(v.result.citations.invalid, []);
  assert.equal(v.result.hasNextSteps, true);
});

test('Ollama errors become clear instructions', async () => {
  const notRunning = createOllamaClient({ baseUrl: 'http://localhost:11434', numCtx: 8192, fetchImpl: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
  await assert.rejects(notRunning.messages.stream({ model: 'qwen3:8b', messages: [] }).finalMessage(), (e) => /ollama serve/.test(friendlyError(e)));
  const missing = createOllamaClient({
    baseUrl: 'http://localhost:11434',
    numCtx: 8192,
    fetchImpl: (async () => new Response('{"error":"model \\"qwen3:8b\\" not found, try pulling it first"}', { status: 404 })) as unknown as typeof fetch,
  });
  await assert.rejects(missing.messages.stream({ model: 'qwen3:8b', messages: [] }).finalMessage(), (e) => friendlyError(e) === 'The model "qwen3:8b" isn\'t installed in Ollama. Run: ollama pull qwen3:8b');
});
