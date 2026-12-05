/**
 * Every tool the advisor can call, gathered from each feature's tools list.
 * To add a tool, add it to your own feature's tools/index.ts. You don't need to edit this file.
 */
import type { AdvisorMode } from '@/shared/types/audit';
import type { ToolContext } from '@/shared/tools/tool-context';
import { toolFailure, type AdvisorTool, type ToolDefinition, type ToolOutcome } from '@/shared/tools/types';
import { policyTools } from '@/features/chat/policy-tool';
import { changeMajorTools } from '@/features/change-major/tools';
import { degreeAuditTools } from '@/features/degree-audit/tools';
import { transferCreditTools } from '@/features/transfer-credit/tools';
import { websiteSearchTools } from '@/features/website-search/tools';

export type { ToolDefinition, ToolOutcome };

const ALL_TOOLS: AdvisorTool[] = [...degreeAuditTools, ...policyTools, ...transferCreditTools, ...changeMajorTools, ...websiteSearchTools];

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

export function runTool(name: string, rawInput: unknown, ctx: ToolContext): ToolOutcome {
  const tool = BY_NAME.get(name);
  if (!tool) return toolFailure(`Unknown tool: ${name}`);
  const input = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  try {
    return tool.run(input, ctx);
  } catch (error) {
    return toolFailure(`Tool failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
