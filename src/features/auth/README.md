# Sign-in and saved chats (item 1)

**Owner:** Evan · **Status:** Google sign-in built; saved chats next

## What works now

- With Google keys in `.env.local`, the app opens on a **Sign in** screen: **Continue with Google**, or **Continue without an account**.
- Once in, the top right shows the person's initials and name and a **Sign out** button. Signing out also wipes their uploaded audit from memory.
- Without the keys, the app runs exactly as before with no sign-in, so teammates can work without setting this up.
- Nothing is saved yet. The signed-in person is kept in an encrypted cookie (Auth.js "JWT session"), so there's no database yet.

## Turn it on (about 10 minutes, once)

1. Go to [console.cloud.google.com](https://console.cloud.google.com), sign in with your own Google account, and create a project called **Ask an Advisor**.
2. Open **APIs & Services → OAuth consent screen** (newer consoles call it **Google Auth Platform**). Set the app name and your email, choose **External**, and under **Test users** add your Gmail and your teammates'. While the app is in testing mode, only those people can sign in.
3. Open **Clients** (or **Credentials**) → **Create client** → **Web application**:
   - Authorized JavaScript origin: `http://localhost:3000`
   - Authorized redirect URI: `http://localhost:3000/api/auth/callback/google`
4. Copy the client ID and secret into `.env.local`:
   ```
   AUTH_GOOGLE_ID=...apps.googleusercontent.com
   AUTH_GOOGLE_SECRET=...
   ```
5. Make a random `AUTH_SECRET` (it encrypts the sign-in cookie). Run this and paste the output after `AUTH_SECRET=`:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
6. Restart `npm run dev`.

Optional: `AUTH_ALLOWED_DOMAINS=northeastern.edu` only lets those email addresses in. Leave it blank for now: Northeastern email runs on Microsoft, so most students sign in to Google with a personal Gmail.

Teammates either get the same three values from you privately (never in Git or a group chat) or make their own client the same way.

## Files

| File | Purpose |
|---|---|
| `auth.ts` | Auth.js setup: the Google provider and the user id (`google:<account id>`) |
| `access.ts` | Rules: is sign-in on, who may sign in, error messages |
| `user.ts` | `currentUser()` for pages and API routes; saved chats will use its `id` |
| `actions.ts` | The sign-in, guest and sign-out buttons' server actions |
| `components/SignInScreen.tsx` | The sign-in screen |
| `components/AccountMenu.tsx` | Name and Sign out (or Guest and Sign in) in the page header |
| `session-store.ts` | The uploaded audit, kept in memory for 60 minutes |
| `../../app/api/auth/[...nextauth]/route.ts` | Auth.js's own endpoints, including the one Google sends people back to |

## Next: saved chats

1. **Database.** SQLite (one file on the laptop) is enough for localhost. Three tables: users, audits (the parsed, de-identified audit) and chats (each question and answer), all keyed by `currentUser().id`.
2. **Save as you go.** In `src/app/api/chat/route.ts`, after each answer, save the question and answer for a signed-in user. Guests stay unsaved.
3. **Past chats panel.** `src/app/api/chats/route.ts` (list, open, delete) and `components/PastChats.tsx` on the right of the page (see `src/shell/README.md`).
4. **Saved audits.** Keep the functions `session-store.ts` exports today so the API routes don't change, and back them with the database for signed-in users.
5. **Delete my data.** A button that removes the user's audits and chats.

## Watch out

- The README promises audits are never written to disk. Saving them breaks that promise: encrypt saved audits, keep the database file out of Git (`*.db` and `*.sqlite` are already ignored), and update the README's privacy section.
- The person's name and email must never go into the AI prompt. Only `user.id` should reach the database.
- Sign-in secrets go in `.env.local` only.

## Tests

`tests/auth.test.ts` covers when sign-in turns on, the allowed-domain rule and the error messages. For saved chats, add tests with a throwaway database: save, list and delete a chat; one user can't open another's chat.
