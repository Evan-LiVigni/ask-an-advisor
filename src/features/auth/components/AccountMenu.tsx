/** Top-right of the page: who's signed in and a sign-out button, or "Guest" and a sign-in button. */
import type { AccountView } from '@/features/auth/access';
import { signInWithGoogle, signOutOfApp } from '@/features/auth/actions';

const initials = (name: string) =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function AccountMenu({ account }: { account: AccountView }) {
  if (!account) return null;
  if (account.kind === 'guest') {
    return (
      <div className="flex shrink-0 items-center gap-2">
        <span className="hidden text-sm text-muted sm:inline">Guest</span>
        <form action={signInWithGoogle}>
          <button type="submit" className="rounded-md border border-line px-2.5 py-1.5 text-sm text-ink hover:border-red hover:text-red-ink">
            Sign in
          </button>
        </form>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 items-center justify-center rounded-full bg-chip text-xs font-semibold text-ink"
      >
        {initials(account.name)}
      </span>
      <span className="hidden max-w-[14rem] truncate text-sm text-ink sm:inline" title={account.email}>
        {account.name}
      </span>
      <form action={signOutOfApp}>
        <button type="submit" className="rounded-md px-2.5 py-1.5 text-sm text-ink hover:bg-chip">
          Sign out
        </button>
      </form>
    </div>
  );
}
