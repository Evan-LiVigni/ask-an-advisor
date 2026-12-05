/**
 * Saved chats (signed-in users): turns the events streamed for one answer into the message that's
 * saved, and saved messages back into what the chat shows. No server-only imports, so the browser
 * can use toUiMessages too.
 */
import type { SavedChatMessage, StreamEvent, ToolRun } from '@/shared/types/chat';

export class AnswerRecorder {
  private content = '';
  private readonly tools = new Map<string, ToolRun>();
  private readonly message: Omit<SavedChatMessage, 'createdAt' | 'content' | 'role' | 'tools'> = {};

  add(event: StreamEvent): void {
    switch (event.type) {
      case 'text':
        this.content += event.delta;
        break;
      case 'tool_start':
        this.tools.set(event.id, { label: event.label });
        break;
      case 'tool_end': {
        const tool = this.tools.get(event.id) ?? { label: event.name };
        this.tools.set(event.id, { ...tool, ok: event.ok, summary: event.summary });
        break;
      }
      case 'sources':
        this.message.sources = [...(this.message.sources ?? []), ...event.sources];
        break;
      case 'escalation':
        this.message.flags = [...(this.message.flags ?? []), ...event.flags.filter((f) => !this.message.flags?.some((x) => x.id === f.id))];
        break;
      case 'verification':
        this.message.verification = event.result;
        break;
      case 'error':
        this.message.error = event.message;
        break;
      default:
        break;
    }
  }

  stopped(): void {
    if (!this.content && !this.message.error) this.message.error = 'Stopped.';
  }

  /** null when there's nothing worth saving. */
  result(): Omit<SavedChatMessage, 'createdAt'> | null {
    if (!this.content.trim() && !this.message.error) return null;
    const tools = [...this.tools.values()];
    return { role: 'assistant', content: this.content, ...(tools.length ? { tools } : {}), ...this.message };
  }
}

export interface UiMessageShape {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tools: Array<{ id: string; label: string; summary?: string; ok?: boolean; done: boolean }>;
  flags: SavedChatMessage['flags'] & object;
  verification?: SavedChatMessage['verification'];
  sources?: SavedChatMessage['sources'];
  error?: string;
}

/** Rebuilds a saved chat's messages in the shape the chat panel shows. */
export function toUiMessages(saved: SavedChatMessage[], chatId: string): UiMessageShape[] {
  return saved.map((m, i) => ({
    id: `${chatId}-${i}`,
    role: m.role,
    content: m.content,
    tools: (m.tools ?? []).map((t, j) => ({ id: `${chatId}-${i}-t${j}`, label: t.label, summary: t.summary, ok: t.ok, done: true })),
    flags: m.flags ?? [],
    ...(m.verification ? { verification: m.verification } : {}),
    ...(m.sources?.length ? { sources: m.sources } : {}),
    ...(m.error ? { error: m.error } : {}),
  }));
}
