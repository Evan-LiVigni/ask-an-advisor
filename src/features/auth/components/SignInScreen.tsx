/** First screen when Google sign-in is turned on. Shown by src/app/page.tsx to anyone not signed in. */
import { continueAsGuest, signInWithGoogle } from '@/features/auth/actions';

export function SignInScreen({ error }: { error: string | null }) {
  return (
    <div className="flex h-dvh flex-col bg-page text-text">
      <header className="flex shrink-0 items-center border-t-4 border-red border-b border-b-line bg-panel px-5 py-2.5">
        <span className="whitespace-nowrap font-display text-lg font-bold text-ink">Ask an Advisor</span>
      </header>
      <main className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-10">
        <div className="w-full max-w-md rounded-lg border border-line bg-panel p-8">
          <h1 className="font-display text-3xl font-bold leading-tight text-ink">Sign in</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-text">
            Ask an Advisor answers questions from your degree audit and Northeastern&apos;s own pages. Sign in with your Google account to get started.
          </p>
          {error && (
            <p role="alert" className="mt-4 rounded-md border border-red bg-chip px-3 py-2 text-sm text-red-ink">
              {error}
            </p>
          )}
          <form action={signInWithGoogle} className="mt-6">
            <button type="submit" className="w-full rounded-md bg-red px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-ink">
              Continue with Google
            </button>
          </form>
          <form action={continueAsGuest} className="mt-3 text-center">
            <button type="submit" className="text-sm text-muted underline underline-offset-2 hover:text-ink">
              Continue without an account
            </button>
          </form>
          <p className="mt-6 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            Your name and email stay on this computer and are never sent to the AI.
          </p>
        </div>
      </main>
    </div>
  );
}
