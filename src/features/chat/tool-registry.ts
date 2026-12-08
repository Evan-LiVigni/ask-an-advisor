/**
 * Every tool the advisor can call, gathered from each feature's tools list.
 * To add a tool, add it to your own feature's tools/index.ts. You don't need to edit this file.
 */
import type { AdvisorMode } from '@/shared/types/audit';
import type { ToolContext } from '@/shared/tools/tool-context';
import { toolFailure, type AdvisorTool, type ToolDefinition, type ToolOutcome } from '@/shared/tools/types';
import { policyTools } from '@/features/chat/policy-tool';
import { changeMajorTools } from '@/features/change-major/tools';
import { classOpeningsTools } from '@/features/class-openings/tools';
import { degreeAuditTools } from '@/features/degree-audit/tools';
import { transferCreditTools } from '@/features/transfer-credit/tools';
import { websiteSearchTools } from '@/features/website-search/tools';

export type { ToolDefinition, ToolOutcome };

const ALL_TOOLS: AdvisorTool[] = [
  ...degreeAuditTools,
  ...policyTools,
  ...transferCreditTools,
  ...changeMajorTools,
  ...websiteSearchTools,
  ...classOpeningsTools,
];

const BY_NAME = new Map<string, AdvisorTool>();
for (const tool of ALL_TOOLS) {
  if (BY_NAME.has(tool.definition.name)) throw new Error(`Two features define a tool named "${tool.definition.name}".`);
  BY_NAME.set(tool.definition.name, tool);
}

export const TOOL_DEFINITIONS: ToolDefinition[] = ALL_TOOLS.map((t) => t.definition);

export function toolsForMode(mode: AdvisorMode): ToolDefinition[] {
  return mode === 'PERSONALIZED' ? TOOL_DEFINITIONS : ALL_TOOLS.filter((t) => !t.personal).map((t) => t.definition);
}

export const TOOL_LABELS: Record<string, string> = Object.fromEntries(ALL_TOOLS.map((t) => [t.definition.name, t.label]));

const failed = (error: unknown) => toolFailure(`Tool failed: ${error instanceof Error ? error.message : String(error)}`);
const inputOf = (raw: unknown) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});

/** Each tool's note for this turn (see AdvisorTool.turnNote), for the tools this mode offers. */
export function toolTurnNotes(mode: AdvisorMode, ctx: ToolContext): string[] {
  const offered = new Set(toolsForMode(mode).map((t) => t.name));
  const notes: string[] = [];
  for (const tool of ALL_TOOLS) {
    if (!tool.turnNote || !offered.has(tool.definition.name)) continue;
    try {
      const note = tool.turnNote(ctx);
      if (note) notes.push(note);
    } catch {
      // a note is a hint; a failing one is skipped
    }
  }
  return notes;
}

/** Tools that should run before the model answers this question (see AdvisorTool.autoRun). */
export function autoToolCalls(mode: AdvisorMode, question: string, ctx: ToolContext): Array<{ name: string; input: Record<string, unknown> }> {
  const offered = new Set(toolsForMode(mode).map((t) => t.name));
  const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  for (const tool of ALL_TOOLS) {
    if (!tool.autoRun || !offered.has(tool.definition.name)) continue;
    try {
      const input = tool.autoRun(question, ctx);
      if (input) calls.push({ name: tool.definition.name, input });
    } catch {
      // the model can still call it
    }
  }
  return calls;
}

/** Runs any tool. The chat engine uses this. */
export async function runTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const tool = BY_NAME.get(name);
  if (!tool) return toolFailure(`Unknown tool: ${name}`);
  try {
    return await tool.run(inputOf(rawInput), ctx);
  } catch (error) {
    return failed(error);
  }
}

/** Runs a tool that answers right away (every tool except ones that wait on a service). Handy in tests. */
export function runToolSync(name: string, rawInput: unknown, ctx: ToolContext): ToolOutcome {
  const tool = BY_NAME.get(name);
  if (!tool) return toolFailure(`Unknown tool: ${name}`);
  try {
    const outcome = tool.run(inputOf(rawInput), ctx);
    if (outcome instanceof Promise) throw new Error(`${name} waits on a service; call runTool instead.`);
    return outcome;
  } catch (error) {
    return failed(error);
  }
}
