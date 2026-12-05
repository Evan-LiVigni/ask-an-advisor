import { NextResponse } from 'next/server';
import { jsonError } from '@/shared/server/http';
import { deleteChat, getChat } from '@/features/auth/saved-data';
import { currentUser } from '@/features/auth/user';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** One past chat with all its messages. Only its owner can open it. */
export async function GET(_request: Request, { params }: Params) {
  const user = await currentUser();
  if (!user) return jsonError('Sign in to see past chats.', 401);
  const chat = getChat(user.email, (await params).id);
  return chat ? NextResponse.json(chat) : jsonError("That chat isn't available.", 404);
}

export async function DELETE(_request: Request, { params }: Params) {
  const user = await currentUser();
  if (!user) return jsonError('Sign in to manage past chats.', 401);
  return deleteChat(user.email, (await params).id) ? NextResponse.json({ deleted: true }) : jsonError("That chat isn't available.", 404);
}
