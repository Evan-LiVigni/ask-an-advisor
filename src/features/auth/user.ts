/**
 * Who is using the app right now. Server-only: call it from pages, route handlers and actions.
 * Saved chats will use currentUser()?.id to decide whose chats to load.
 */
import { cookies } from 'next/headers';
import { authConfigured, GUEST_COOKIE } from '@/features/auth/access';
import { auth } from '@/features/auth/auth';

export interface SignedInUser {
  /** "google:<account id>"; stable even if the email changes. */
  id: string;
  name: string;
  email: string;
}

export async function currentUser(): Promise<SignedInUser | null> {
  if (!authConfigured()) return null;
  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.email) return null;
  return { id: user.id, name: user.name?.trim() || user.email, email: user.email };
}

export async function isGuest(): Promise<boolean> {
  return (await cookies()).get(GUEST_COOKIE)?.value === '1';
}
