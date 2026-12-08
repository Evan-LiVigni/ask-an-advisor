/**
 * The contract every advisor tool follows. Each feature exports a list of these from its
 * tools/index.ts, and the chat's tool registry (src/features/chat/tool-registry.ts) gathers them.
 */
import type { EscalationFlag } from '@/shared/types/chat';
import type { ToolContext } from '@/shared/tools/tool-context';

/** A tool as the model sees it: a name, what it does, and its input as JSON Schema. */
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

/** What a tool hands back to the chat engine. */
export interface ToolOutcome {
  ok: boolean;
  result: unknown;
  /** One short line for the chat's progress display. */
  summary: string;
  /** Advisor flags this result raises (overload, transfer credit, and so on). */
  escalations: EscalationFlag[];
}

export interface AdvisorTool {
  definition: ToolDefinition;
  /** Shown in the chat while the tool runs, such as "Checking prerequisites". */
  label: string;
  /** true when the tool needs the student's audit. Personal tools are hidden when no audit is attached. */
  personal: boolean;
  /**
   * Never calls the chat model. Most tools are plain calculations and return right away; a tool
   * that needs a service (the website search asks Ollama to embed the question) returns a Promise.
   */
  run(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome | Promise<ToolOutcome>;
  /**
   * Optional: one line for this turn's prompt about what the tool can use right now (for example
   * "a what-if audit is loaded"), so the model knows to call it. Return null when there's nothing to say.
   */
  turnNote?(ctx: ToolContext): string | null;
  /**
   * Optional: the input to run this tool with before the model answers, when the question plainly
   * needs it (a small local model can skip the call and guess). Return null to leave it to the model.
   */
  autoRun?(question: string, ctx: ToolContext): Record<string, unknown> | null;
}

export const toolFailure = (message: string): ToolOutcome => ({ ok: false, result: { error: message }, summary: message, escalations: [] });
