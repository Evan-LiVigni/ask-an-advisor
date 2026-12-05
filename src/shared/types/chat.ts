import type { AdvisorMode } from '@/shared/types/audit';

export type ChatRole = 'user' | 'assistant';

/** A prior turn as sent from the browser. Only plain text travels; tool traffic is re-derived. */
export interface ChatTurn {
  role: ChatRole;
  content: string;
}

export interface ChatRequestBody {
  messages: ChatTurn[];
  /** The browser believes an audit is attached; lets the server report an expired session. */
  expectsAudit?: boolean;
}

/** Name of any tool a feature registers (see src/shared/tools/types.ts). */
export type ToolName = string;

/** Topics that need a human decision-maker under Northeastern policy. */
export type EscalationId =
  | 'OVERLOAD'
  | 'REDUCED_LOAD'
  | 'TRANSFER_CREDIT'
  | 'ACADEMIC_STANDING'
  | 'COOP'
  | 'INTERNATIONAL'
  | 'PETITION_EXCEPTION'
  | 'GRADUATION_CLEARANCE';

export interface EscalationFlag {
  id: EscalationId;
  title: string;
  reason: string;
  contact: string;
  source: 'MESSAGE' | 'AUDIT' | 'TOOL';
}

/** Post-answer check of every course code, credit figure, and citation in the advisor's reply. */
export interface AnswerVerification {
  courseCodes: { checked: number; unverified: string[] };
  creditFigures: { checked: number; unverified: string[] };
  citations: { count: number; invalid: string[] };
  hasNextSteps: boolean;
}

/** Newline-delimited JSON events streamed from POST /api/chat. */
export type StreamEvent =
  | { type: 'meta'; mode: AdvisorMode; auditLabel: string | null; notice?: 'AUDIT_EXPIRED' }
  | { type: 'escalation'; flags: EscalationFlag[] }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; label: string }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; summary: string }
  | { type: 'verification'; result: AnswerVerification }
  | { type: 'done'; stopReason: string | null }
  | { type: 'error'; message: string };
