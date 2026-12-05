import { allowedDomains, authConfigured, signInErrorMessage, type AccountView } from '@/features/auth/access';
import { SignInScreen } from '@/features/auth/components/SignInScreen';
import { currentUser, isGuest } from '@/features/auth/user';
import { AdvisorApp } from '@/shell/AdvisorApp';
import { connection } from 'next/server';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Render per request: who's signed in, and whether sign-in is on, is only known at request time.
  await connection();
  // Without Google keys in .env.local the app runs as before, with no sign-in.
  if (!authConfigured()) return <AdvisorApp account={null} />;

  const user = await currentUser();
  if (user) return <AdvisorApp account={{ kind: 'user', name: user.name, email: user.email }} />;
  if (await isGuest()) return <AdvisorApp account={{ kind: 'guest' } satisfies AccountView} />;
  return <SignInScreen error={signInErrorMessage((await searchParams).error, allowedDomains())} />;
}
