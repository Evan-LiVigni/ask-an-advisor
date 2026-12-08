/**
 * Change of major (item 4): the what-if audit and its comparison with the current audit.
 *
 * GET    → the comparison for the what-if audit already uploaded this visit, if any.
 * POST   → upload a what-if audit (multipart: file | text | sample=1, or JSON { text | sample }),
 *          or JSON { program } to estimate one from the online catalog for a major picked by name
 *          (see /api/major/programs and src/features/change-major/catalog/).
 * DELETE → forget the what-if audit.
 *
 * The what-if audit is parsed with the degree-audit parser and kept with the current audit (see
 * src/features/change-major/what-if-store.ts): in memory, and for a signed-in student also encrypted
 * in their account, so it is still there after the app restarts. Responses never include the
 * student's name or NUID: the comparison carries program details and course lines only.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { parseDegreeAudit } from '@/features/degree-audit/parser';
import { accountSession } from '@/features/auth/account-session';
import { allowRequest } from '@/features/auth/session-store';
import { comparePrograms, MIN_RECORD_MATCH } from '@/features/change-major/compare';
import type { MajorPayload } from '@/features/change-major/types';
import { SAMPLE_WHAT_IF_TEXT } from '@/features/change-major/sample-what-if';
import { clearWhatIf, getWhatIf, setWhatIf, type WhatIfOwner } from '@/features/change-major/what-if-store';
import { catalogWhatIf } from '@/features/change-major/catalog/service';
import type { AccountSession } from '@/features/auth/account-session';
import type { ParsedDegreeAudit } from '@/shared/types/audit';
import { getServerConfig } from '@/shared/server/config';
import { jsonError, withSessionCookie } from '@/shared/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACCEPTED_NAME = /\.(pdf|html?|txt)$/i;

/** The signed-in student and their open saved audit, so the what-if audit is kept in the account. */
function ownerOf(state: AccountSession): WhatIfOwner | null {
  return state.user && state.session ? { email: state.user.email, auditId: state.session.savedAuditId ?? null } : null;
}

function payload(current: ParsedDegreeAudit | null, owner: WhatIfOwner | null): MajorPayload {
  const entry = getWhatIf(current, owner);
  return {
    hasCurrentAudit: Boolean(current),
    sampleAvailable: Boolean(current?.header.isSample),
    fileName: entry?.fileName ?? null,
    savedToAccount: Boolean(entry?.savedId),
    canSaveToAccount: Boolean(owner?.auditId),
    comparison: current && entry ? comparePrograms(current, entry.audit) : null,
  };
}

export async function GET(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  const res = NextResponse.json(payload(state.session?.audit ?? null, ownerOf(state)));
  return state.session ? withSessionCookie(res, state.session.sessionId, getServerConfig().sessionTtlMinutes * 60) : res;
}

export async function POST(request: NextRequest) {
  const config = getServerConfig();
  const state = await accountSession(request, { create: false });
  const session = state.session;
  if (!session?.audit) return jsonError('Add your current degree audit first. The what-if audit is compared with it.', 409);
  if (!allowRequest(session)) return jsonError('Too many requests. Wait a few minutes and try again.', 429);

  let bytes: Uint8Array | null = null;
  let fileName: string | null = null;
  let mimeType: string | null = null;
  let isSample = false;
  try {
    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (file && typeof file !== 'string') {
        if (file.size > config.maxUploadBytes) return jsonError('That file is larger than 15 MB. Save the what-if audit as PDF or HTML and try again.', 413);
        if (file.name && !ACCEPTED_NAME.test(file.name)) return jsonError('Upload the what-if audit as a PDF, HTML, or text file.', 415);
        bytes = new Uint8Array(await file.arrayBuffer());
        fileName = file.name || null;
        mimeType = file.type || null;
      }
      const text = form.get('text');
      if (!bytes && typeof text === 'string' && text.trim()) bytes = new TextEncoder().encode(text);
      isSample = form.get('sample') === '1';
    } else {
      const body = (await request.json()) as { text?: unknown; sample?: unknown; program?: unknown };
      if (typeof body.program === 'string' && body.program.trim()) {
        const result = await catalogWhatIf(session.audit, body.program.trim().slice(0, 200));
        if (!result.ok) return jsonError(result.error, result.status);
        setWhatIf(session.audit, { audit: result.whatIf, fileName: `Catalog: ${result.program.name}`, attachedAt: Date.now() }, ownerOf(state));
        const res = NextResponse.json(payload(session.audit, ownerOf(state)));
        return withSessionCookie(res, session.sessionId, config.sessionTtlMinutes * 60);
      }
      if (typeof body.text === 'string' && body.text.trim()) bytes = new TextEncoder().encode(body.text);
      isSample = body.sample === true;
    }
  } catch {
    return jsonError('The upload could not be read. Try again.', 400);
  }

  if (isSample) {
    if (!session.audit.header.isSample) return jsonError('The sample what-if audit only goes with the sample audit. Upload your own what-if audit instead.', 400);
    bytes = new TextEncoder().encode(SAMPLE_WHAT_IF_TEXT);
    fileName = 'sample-what-if-economics.txt';
    mimeType = 'text/plain';
  }
  if (!bytes || bytes.length === 0) return jsonError('Choose your what-if audit file, or paste its text.', 400);

  let whatIf: ParsedDegreeAudit;
  try {
    whatIf = (await parseDegreeAudit({ bytes, fileName, mimeType, isSample })).audit;
  } catch {
    return jsonError('The what-if audit could not be read. Save it from myPAWS as PDF or HTML and try again.', 422);
  }
  if (whatIf.requirements.length === 0) return jsonError("That file doesn't look like a degree audit. Save the what-if audit from myPAWS as PDF or HTML.", 422);

  const comparison = comparePrograms(session.audit, whatIf);
  if (comparison.recordMatch.ratio < MIN_RECORD_MATCH) {
    return jsonError(
      `That what-if audit lists different courses from your current audit (${comparison.recordMatch.matched} of ${Math.max(comparison.recordMatch.current, comparison.recordMatch.whatIf)} match), so it doesn't look like your record. Run it from your own Student Hub.`,
      422,
    );
  }

  setWhatIf(session.audit, { audit: whatIf, fileName, attachedAt: Date.now() }, ownerOf(state));
  const res = NextResponse.json(payload(session.audit, ownerOf(state)));
  return withSessionCookie(res, session.sessionId, config.sessionTtlMinutes * 60);
}

export async function DELETE(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  clearWhatIf(state.session?.audit ?? null, ownerOf(state));
  return NextResponse.json(payload(state.session?.audit ?? null, ownerOf(state)));
}
