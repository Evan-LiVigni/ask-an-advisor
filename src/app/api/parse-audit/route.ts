import { NextResponse, type NextRequest } from 'next/server';
import { SAMPLE_AUDIT_TEXT, SAMPLE_STUDENT_CONTEXT } from '@/features/degree-audit/sample-audit';
import { friendlyError } from '@/features/chat/engine';
import { buildAuditFromLines, confidenceRank, looksLikeDegreeAudit, NOT_AN_AUDIT_MESSAGE, parseDegreeAudit } from '@/features/degree-audit/parser';
import { restructureWithClaude } from '@/features/degree-audit/parser/assist';
import { getLlmClient } from '@/shared/llm/llm-client';
import { getServerConfig } from '@/shared/server/config';
import { jsonError, withSessionCookie } from '@/shared/server/http';
import { allowRequest, attachAudit } from '@/features/auth/session-store';
import { accountSession, sessionPayload } from '@/features/auth/account-session';
import { saveAudit } from '@/features/auth/saved-data';
import { sanitizeStudentContext } from '@/shared/student-context';
import { carryPlanForward } from '@/shared/schedule/husky-plan';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACCEPTED_NAME = /\.(pdf|html?|txt)$/i;

/** POST multipart (file | text, context, assist) or JSON ({ text | sample, context }). */
export async function POST(request: NextRequest) {
  const config = getServerConfig();
  const state = await accountSession(request, { create: true });
  const session = state.session!;
  if (!allowRequest(session)) return jsonError('Too many requests. Wait a few minutes and try again.', 429);

  let bytes: Uint8Array | null = null;
  let fileName: string | null = null;
  let mimeType: string | null = null;
  let isSample = false;
  let assist = false;
  let contextInput: unknown = null;

  try {
    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (file && typeof file !== 'string') {
        if (file.size > config.maxUploadBytes) return jsonError('That file is larger than 15 MB. Export the audit as PDF or HTML and try again.', 413);
        if (file.name && !ACCEPTED_NAME.test(file.name)) return jsonError('Upload the audit as a PDF, HTML, or text file.', 415);
        bytes = new Uint8Array(await file.arrayBuffer());
        fileName = file.name || null;
        mimeType = file.type || null;
      }
      const text = form.get('text');
      if (!bytes && typeof text === 'string' && text.trim()) bytes = new TextEncoder().encode(text);
      isSample = form.get('sample') === '1';
      assist = form.get('assist') === '1';
      const ctx = form.get('context');
      if (typeof ctx === 'string' && ctx.trim()) contextInput = JSON.parse(ctx);
    } else {
      const body = (await request.json()) as { text?: unknown; sample?: unknown; context?: unknown };
      if (typeof body.text === 'string' && body.text.trim()) bytes = new TextEncoder().encode(body.text);
      isSample = body.sample === true;
      contextInput = body.context ?? null;
    }
  } catch {
    return jsonError('The upload could not be read. Try again.', 400);
  }

  if (isSample) {
    bytes = new TextEncoder().encode(SAMPLE_AUDIT_TEXT);
    fileName = 'sample-degree-audit.txt';
    mimeType = 'text/plain';
    contextInput = contextInput ?? SAMPLE_STUDENT_CONTEXT;
  }
  if (!bytes || bytes.length === 0) return jsonError('Choose a degree audit file, paste its text, or load the sample audit.', 400);

  let parsed: Awaited<ReturnType<typeof parseDegreeAudit>>;
  try {
    parsed = await parseDegreeAudit({ bytes, fileName, mimeType, isSample });
  } catch {
    return jsonError('The audit could not be read. If it is a scanned image, run a new audit in Student Hub and save it as PDF or HTML.', 422);
  }

  let audit = parsed.audit;
  if (assist) {
    const llm = await getLlmClient(config);
    if (!llm.ok) {
      audit.parseReport.warnings.unshift(`AI-assisted reading isn't available: ${llm.message}`);
    } else {
      try {
        const assisted = await restructureWithClaude(parsed.lines, { client: llm.client, model: config.model, maxTokens: config.maxTokens * 2 });
        const alternative = buildAuditFromLines(assisted.lines, { format: audit.parseReport.sourceFormat, fileName, isSample, method: 'AI_ASSISTED' });
        alternative.parseReport.warnings.unshift(...assisted.notes);
        if (confidenceRank(alternative) >= confidenceRank(audit)) audit = alternative;
        else audit.parseReport.warnings.unshift('AI-assisted reading did not improve on the standard reading, so the standard reading is shown.');
      } catch (error) {
        audit.parseReport.warnings.unshift(`AI-assisted reading failed (${friendlyError(error)}), so the standard reading is shown.`);
      }
    }
  }

  // Not an audit at all: say so, and keep whatever audit the session already has.
  if (!looksLikeDegreeAudit(audit)) return jsonError(NOT_AN_AUDIT_MESSAGE, 422);

  const context = carryPlanForward(sanitizeStudentContext(contextInput, audit), audit, { audit: session.audit, context: session.context });
  const reReading = assist ? session.savedAuditId : null;
  attachAudit(session, audit, context);
  session.savedAuditId = null;
  if (state.user) {
    // Save it to the person's account so they don't have to upload it again.
    try {
      session.savedAuditId = saveAudit(state.user.email, { audit, context, fileName, replaceId: reReading }, state.user.name);
    } catch (error) {
      state.saveProblem = error instanceof Error ? error.message : String(error);
    }
  }
  const res = NextResponse.json(sessionPayload(state));
  return withSessionCookie(res, session.sessionId, config.sessionTtlMinutes * 60);
}
