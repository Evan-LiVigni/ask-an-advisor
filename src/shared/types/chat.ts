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
  /** Saved chat to add this question to (signed-in users). Omit to start a new one. */
  chatId?: string | null;
}

/** A tool the advisor ran for an answer, as the chat shows it. */
export interface ToolRun {
  label: string;
  summary?: string;
  ok?: boolean;
}

/** One saved question or answer. Answers keep what the chat showed beside them. */
export interface SavedChatMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  tools?: ToolRun[];
  flags?: EscalationFlag[];
  sources?: WebSource[];
  verification?: AnswerVerification;
  error?: string;
}

export interface SavedChatSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export interface SavedChat {
  id: string;
  title: string;
  messages: SavedChatMessage[];
}

export interface SavedAuditSummary {
  id: string;
  /** Program name from the audit, e.g. "Business Administration, BSBA (Boston)". */
  label: string;
  fileName: string | null;
  uploadedAt: string;
  active: boolean;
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
  | 'GRADUATION_CLEARANCE'
  | 'CHANGE_OF_MAJOR';

export interface EscalationFlag {
  id: EscalationId;
  title: string;
  reason: string;
  contact: string;
  source: 'MESSAGE' | 'AUDIT' | 'TOOL';
}

/** A web page passage the website search returned this turn. The answer cites it as [src:n]. */
export interface WebSource {
  n: number;
  /** The passage's fingerprint, so the same passage found twice keeps one number. */
  id: string;
  title: string;
  url: string;
  section: string;
  site: string;
  /** Date the scraper saved the page (YYYY-MM-DD). */
  scraped: string;
}

/** Post-answer check of every course code, credit figure, and citation in the advisor's reply. */
export interface AnswerVerification {
  courseCodes: { checked: number; unverified: string[] };
  creditFigures: { checked: number; unverified: string[] };
  citations: { count: number; invalid: string[] };
  /** [src:N] web page citations; invalid ones name a number the search never returned. */
  sources: { count: number; invalid: string[] };
  hasNextSteps: boolean;
}

/** Newline-delimited JSON events streamed from POST /api/chat. */
export type StreamEvent =
  | { type: 'meta'; mode: AdvisorMode; auditLabel: string | null; notice?: 'AUDIT_EXPIRED' }
  | { type: 'chat'; chatId: string; title: string }
  | { type: 'escalation'; flags: EscalationFlag[] }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string; label: string }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; summary: string }
  | { type: 'sources'; sources: WebSource[] }
  | { type: 'verification'; result: AnswerVerification }
  | { type: 'done'; stopReason: string | null }
  | { type: 'error'; message: string };
