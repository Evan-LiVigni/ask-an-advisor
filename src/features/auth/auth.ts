/**
 * Google sign-in through Auth.js (next-auth v5).
 *
 * Reads AUTH_SECRET, AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET from .env.local. The signed-in user is
 * kept in an encrypted, httpOnly cookie (a "JWT session"), so sign-in needs no database. Saved
 * chats will add one and store them under session.user.id.
 *
 * The student's name and email stay in that cookie and on the page. They are never sent to the AI.
 */
import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import { allowedDomains, canSignIn, googleUserId } from '@/features/auth/access';

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  session: { strategy: 'jwt', maxAge: 7 * 24 * 60 * 60 },
  // The app runs on localhost, not a hosted platform that vouches for the address.
  trustHost: true,
  // Our home page shows the sign-in button and any error (as /?error=...).
  pages: { signIn: '/', error: '/' },
  callbacks: {
    signIn({ account, profile }) {
      return account?.provider === 'google' && canSignIn(profile, allowedDomains());
    },
    jwt({ token, account, profile }) {
      if (account?.provider === 'google' && profile?.sub) token.uid = googleUserId(profile.sub);
      return token;
    },
    session({ session, token }) {
      if (session.user && typeof token.uid === 'string') session.user.id = token.uid;
      return session;
    },
  },
});
