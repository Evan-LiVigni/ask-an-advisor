'use server';
/**
 * Sign-in buttons call these. Each runs on the server as its own request (a Server Action),
 * so it checks nothing it receives from the browser.
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { authConfigured, GUEST_COOKIE } from '@/features/auth/access';
import { signIn, signOut } from '@/features/auth/auth';
import { destroySession, SESSION_COOKIE } from '@/features/auth/session-store';

/** Sends the browser to Google, then back to the home page. */
export async function signInWithGoogle(): Promise<void> {
  if (!authConfigured()) redirect('/');
  await signIn('google', { redirectTo: '/' });
}

/** Use the app without an account for this browser session. */
export async function continueAsGuest(): Promise<void> {
  (await cookies()).set(GUEST_COOKIE, '1', { httpOnly: true, sameSite: 'lax', path: '/' });
  redirect('/');
}

/** Signs out and wipes the uploaded audit from memory, so the next person at this computer starts clean. */
export async function signOutOfApp(): Promise<void> {
  const jar = await cookies();
  destroySession(jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  jar.delete(GUEST_COOKIE);
  if (authConfigured()) await signOut({ redirectTo: '/' });
  redirect('/');
}
