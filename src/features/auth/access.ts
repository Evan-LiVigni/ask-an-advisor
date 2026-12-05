/**
 * Sign-in rules, kept apart from Auth.js so they can be tested on their own.
 */

type Env = Record<string, string | undefined>;

/** Sign-in turns on only when all three keys are in .env.local. Without them the app runs as before. */
export function authConfigured(env: Env = process.env): boolean {
  return ['AUTH_SECRET', 'AUTH_GOOGLE_ID', 'AUTH_GOOGLE_SECRET'].every((k) => Boolean(env[k]?.trim()));
}

/** AUTH_ALLOWED_DOMAINS=northeastern.edu,husky.neu.edu limits sign-in to those email domains. Blank allows any. */
export function allowedDomains(env: Env = process.env): string[] {
  return (env.AUTH_ALLOWED_DOMAINS ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

export interface GoogleProfileLike {
  sub?: string | null;
  email?: string | null;
  email_verified?: boolean | null;
}

/** Google must vouch for the email, and it must match an allowed domain (or a subdomain of one) if any are set. */
export function canSignIn(profile: GoogleProfileLike | null | undefined, domains: string[]): boolean {
  const email = profile?.email?.trim().toLowerCase();
  if (!email || !profile?.sub || profile.email_verified === false) return false;
  if (!domains.length) return true;
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** The id saved chats will be stored under. Google's account id never changes, unlike an email address. */
export const googleUserId = (sub: string): string => `google:${sub}`;

/** Guests skip sign-in for this browser session; nothing of theirs will be saved. */
export const GUEST_COOKIE = 'aaa_guest';

/** Auth.js sends people back to "/?error=<code>" when sign-in fails. */
export function signInErrorMessage(code: string | string[] | undefined, domains: string[] = []): string | null {
  const c = Array.isArray(code) ? code[0] : code;
  if (!c) return null;
  if (c === 'AccessDenied') {
    return domains.length
      ? `Sign in with a Google account ending in ${domains.map((d) => `@${d}`).join(' or ')}.`
      : "That Google account couldn't be used. Try another account.";
  }
  if (c === 'Configuration') return "Sign-in isn't set up correctly on this computer. Check the AUTH_ settings in .env.local.";
  return 'Sign-in didn\'t finish. Please try again.';
}

/** What the page header shows: the signed-in person, a guest, or nothing when sign-in is off. */
export type AccountView = { kind: 'user'; name: string; email: string } | { kind: 'guest' } | null;
