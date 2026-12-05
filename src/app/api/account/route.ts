import { NextResponse, type NextRequest } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { accountSession } from '@/features/auth/account-session';
import { deleteAllData } from '@/features/auth/saved-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** "Delete my saved data": every saved audit and chat for the signed-in person. */
export async function DELETE(request: NextRequest) {
  const state = await accountSession(request, { create: false });
  if (!state.user) return jsonError('Sign in first.', 401);
  deleteAllData(state.user.email);
  if (state.session) {
    state.session.audit = null;
    state.session.savedAuditId = null;
    state.session.auditAttachedAt = null;
    state.session.restoreChecked = true;
  }
  return NextResponse.json({ deleted: true });
}
