/**
 * Who is using the app right now. Server-only: call it from pages, route handlers and actions.
 * Saved audits and chats are stored under the person's email (lowercased).
 */
import { cookies } from 'next/headers';
import { authConfigured, GUEST_COOKIE } from '@/features/auth/access';
import { auth } from '@/features/auth/auth';

export interface SignedInUser {
  /** Lowercased; the key for everything saved for this person. */
  email: string;
  name: string;
}

export async function currentUser(): Promise<SignedInUser | null> {
  if (!authConfigured()) return null;
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) return null;
  return { email, name: session?.user?.name?.trim() || email };
}

export async function isGuest(): Promise<boolean> {
  return (await cookies()).get(GUEST_COOKIE)?.value === '1';
}
