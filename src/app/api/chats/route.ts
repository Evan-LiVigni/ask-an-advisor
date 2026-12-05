import { NextResponse } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { listChats } from '@/features/auth/saved-data';
import { currentUser } from '@/features/auth/user';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The signed-in person's past chats, most recent first. */
export async function GET() {
  const user = await currentUser();
  if (!user) return jsonError('Sign in to see past chats.', 401);
  try {
    return NextResponse.json({ chats: listChats(user.email) });
  } catch (error) {
    return jsonError(`Past chats couldn't be loaded: ${error instanceof Error ? error.message : String(error)}`, 500);
  }
}
