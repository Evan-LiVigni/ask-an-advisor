/**
 * Advisor turn engine: streams the model's answer, runs tools when asked, and yields
 * StreamEvents (NDJSON on the wire). Tool traffic is re-derived on every request; only plain-text
 * turns travel from the browser. The client is injected so tests can run without the network.
 */
import type { ParsedDegreeAudit, StudentContext } from '@/shared/types/audit';
import type { ChatTurn, StreamEvent, WebSource } from '@/shared/types/chat';
import type { CourseCatalog } from '@/shared/catalog/catalog';
import { prettyTitle } from '@/shared/format';
import type { AnthropicLike, LlmContentBlock } from '@/shared/llm/llm';
import { buildAdvisorContext } from '@/features/chat/context';
import { auditEscalations, mergeFlags, scanMessageForEscalations } from '@/shared/escalations';
import { verifyAnswer } from '@/features/chat/grounding';
import { buildSystemPrompt } from '@/features/chat/prompt';
import { autoToolCalls, runTool, TOOL_LABELS, toolsForMode, toolTurnNotes } from '@/features/chat/tool-registry';

export const MAX_TOOL_ROUNDS = 8;
const MAX_TURNS = 24;

export interface AdvisorTurnInput {
  turns: ChatTurn[];
  audit: ParsedDegreeAudit | null;
  context: StudentContext;
  catalog: CourseCatalog;
  client: AnthropicLike;
  model: string;
  maxTokens: number;
  effort: string | null;
  signal?: AbortSignal;
  now?: Date;
  notice?: 'AUDIT_EXPIRED';
}

export function friendlyError(error: unknown): string {
  if (error && typeof error === 'object' && typeof (error as { userMessage?: unknown }).userMessage === 'string') {
    return (error as { userMessage: string }).userMessage;
  }
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status?: unknown }).status) : Number.NaN;
  const message = error instanceof Error ? error.message : '';
  if ((error instanceof Error && error.name === 'AbortError') || /aborted/i.test(message)) return 'Stopped.';
  if (status === 401) return 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.local.';
  if (status === 403) return 'This API key does not have access to the configured model. Check ANTHROPIC_MODEL.';
  if (status === 404) return 'The configured model was not found. Check ANTHROPIC_MODEL in .env.local.';
  if (status === 429) return 'The Anthropic API rate limit was reached. Wait a minute and ask again.';
  if (status === 529 || status === 503) return 'The model is temporarily overloaded. Try again in a moment.';
  if (status >= 500) return 'The model service had an error. Try again in a moment.';
  return 'Something went wrong while answering. Try again.';
}

export function auditLabel(audit: ParsedDegreeAudit | null): string | null {
  if (!audit) return null;
  const program = audit.header.degree ?? audit.header.majors[0] ?? 'Degree audit';
  return `${prettyTitle(program)}${audit.header.isSample ? ' (sample)' : ''}`;
}

function textDelta(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as { type?: unknown; delta?: { type?: unknown; text?: unknown } };
  return e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string' ? e.delta.text : null;
}

type ApiMessage = { role: 'user' | 'assistant'; content: string | LlmContentBlock[] | Array<Record<string, unknown>> };

export async function* runAdvisorTurn(input: AdvisorTurnInput): AsyncGenerator<StreamEvent> {
  const now = input.now ?? new Date();
  const mode = input.audit ? 'PERSONALIZED' : 'GENERAL';
  yield { type: 'meta', mode, auditLabel: auditLabel(input.audit), ...(input.notice ? { notice: input.notice } : {}) };

  const turns = input.turns.slice(-MAX_TURNS);
  while (turns.length && turns[0].role !== 'user') turns.shift();
  const question = turns[turns.length - 1]?.content ?? '';
  const userTurns = turns.filter((t) => t.role === 'user');
  const flags = mergeFlags(
    scanMessageForEscalations(question, input.context),
    auditEscalations(input.audit, input.context, { firstTurn: userTurns.length === 1, message: question }),
  );
  const emitted = new Set(flags.map((f) => f.id));
  if (flags.length) yield { type: 'escalation', flags };

  const webSources: WebSource[] = [];
  const toolCtx = { audit: input.audit, context: input.context, catalog: input.catalog, now, webSources, signal: input.signal };
  const system = buildSystemPrompt({
    mode,
    auditContext: input.audit ? buildAdvisorContext(input.audit) : null,
    studentContext: input.context,
    catalogEdition: input.catalog.edition,
    today: now,
    flags,
    toolNotes: toolTurnNotes(mode, toolCtx),
  });
  const tools = toolsForMode(mode);
  const messages: ApiMessage[] = turns.map((t) => ({ role: t.role, content: t.content }));
  const toolResults: unknown[] = [];
  let answer = '';
  let stopReason: string | null = null;

  /** Runs the tool calls of one assistant turn and returns the tool_result blocks for the next message. */
  async function* runCalls(calls: Array<{ id: string; name: string; input: unknown }>): AsyncGenerator<StreamEvent, Array<Record<string, unknown>>> {
    const results: Array<Record<string, unknown>> = [];
    for (const { id, name, input: toolInput } of calls) {
      yield { type: 'tool_start', id, name, label: TOOL_LABELS[name as keyof typeof TOOL_LABELS] ?? name };
      const known = webSources.length;
      const outcome = await runTool(name, toolInput, toolCtx);
      toolResults.push(outcome.result);
      yield { type: 'tool_end', id, name, ok: outcome.ok, summary: outcome.summary };
      if (webSources.length > known) yield { type: 'sources', sources: webSources.slice(known) };
      const fresh = outcome.escalations.filter((f) => !emitted.has(f.id));
      if (fresh.length) {
        for (const f of fresh) emitted.add(f.id);
        yield { type: 'escalation', flags: fresh };
      }
      results.push({ type: 'tool_result', tool_use_id: id, content: JSON.stringify(outcome.result), ...(outcome.ok ? {} : { is_error: true }) });
    }
    return results;
  }

  // Tools the question plainly needs run first, as if the model had called them.
  const auto = autoToolCalls(mode, question, toolCtx).map((c, i) => ({ id: `auto_${i + 1}`, name: c.name, input: c.input }));
  if (auto.length) {
    const results = yield* runCalls(auto);
    messages.push({ role: 'assistant', content: auto.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })) });
    messages.push({ role: 'user', content: results });
  }

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const body: Record<string, unknown> = {
      model: input.model,
      max_tokens: input.maxTokens,
      system: [
        { type: 'text', text: system.stable, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: system.turn },
      ],
      messages,
      tools,
    };
    if (input.effort) body.output_config = { effort: input.effort };

    const stream = input.client.messages.stream(body, { signal: input.signal });
    let separatorPending = answer.length > 0;
    for await (const event of stream) {
      const delta = textDelta(event);
      if (!delta) continue;
      let text = delta;
      if (separatorPending) {
        text = (answer.endsWith('\n\n') ? '' : answer.endsWith('\n') ? '\n' : '\n\n') + text;
        separatorPending = false;
      }
      answer += text;
      yield { type: 'text', delta: text };
    }
    const message = await stream.finalMessage();
    stopReason = message.stop_reason;
    // The assistant content goes back verbatim (thinking blocks included) so the tool loop stays valid.
    messages.push({ role: 'assistant', content: message.content });
    if (message.stop_reason !== 'tool_use') break;

    const calls = message.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id ?? ''), name: String(b.name ?? ''), input: b.input }));
    const results = yield* runCalls(calls);
    messages.push({ role: 'user', content: results });
    if (round === MAX_TOOL_ROUNDS - 1) {
      const note = '\n\n_I reached the limit on calculations for one answer. Ask a narrower question and I’ll pick up from there._';
      answer += note;
      yield { type: 'text', delta: note };
    }
  }

  if (stopReason === 'max_tokens') {
    const note = '\n\n_I ran out of room for this answer. Ask me to continue._';
    answer += note;
    yield { type: 'text', delta: note };
  } else if (stopReason === 'refusal') {
    const note = '\n\n_I can’t help with that request._';
    answer += note;
    yield { type: 'text', delta: note };
  }

  yield {
    type: 'verification',
    result: verifyAnswer(answer, { audit: input.audit, catalog: input.catalog, toolResults, webSources, userText: userTurns.map((t) => t.content).join('\n'), studentContext: input.context }),
  };
  yield { type: 'done', stopReason };
}
