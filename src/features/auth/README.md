# Sign-in and saved chats (item 1)

**Owner:** Evan · **Status:** built

## What works now

- With Google keys in `.env.local`, the app opens on a **Sign in** screen: **Continue with Google**, or **Continue without an account**.
- **Everything a signed-in person does is saved under their email.** Every question and answer goes into a chat they can reopen from **Past chats** on the right and keep going. Every audit they upload is saved, so the next visit opens straight to it with no re-upload (up to 5 saved audits; switch between them from the upload screen).
- Signed-in people land on the chat with past chats beside it, even before adding an audit. The chat answers general questions without an audit.
- **Clear audit data** deletes the saved copy of that audit. **Delete all my saved data** (bottom of Past chats) deletes everything for that email. Signing out wipes the audit from memory.
- Guests (and everyone, when the keys aren't set) work exactly as before: nothing is saved.

## How saving works

```
Google sign-in → email (lowercased) is the key for everything below
  .data/ask-an-advisor.db   one SQLite file on this computer; git ignores it
    users      email, name, first and last visit
    audits     each uploaded audit and its planning details      (encrypted)
    chats      one row per conversation, titled by its first question (encrypted)
    messages   every question and answer, with the tools, sources and checks shown beside it (encrypted)
    what_if_audits  the what-if audit from Change of major, one per saved audit (encrypted, file name included)
```

- **SQLite comes with Node.js 22.13 and later**, so there's nothing to install. Node prints one "SQLite is an experimental feature" warning when the server starts; that's expected.
- **Encryption:** contents are sealed with AES-256-GCM using a key made from `AUTH_SECRET`. The file alone shows only emails, ids and dates. Changing `AUTH_SECRET` makes old saved data unreadable (it shows as "Unreadable"), so keep it the same.
- **Only the owner sees their data.** Every database query includes the signed-in email, and the API answers 404 for anyone else's chat or audit.
- **Restoring:** the audit still lives in memory while someone is using the app (`session-store.ts`). When that copy is missing (after the 60-minute timeout, a restart, or a new visit), `account-session.ts` reopens their most recently used saved audit.
- The original PDF isn't stored, only what was read from it. That's all the app needs, and it keeps the student's name and NUID out of the file. (**Try AI-assisted reading** needs the file, so it appears only right after an upload.)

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
| `auth.ts` | Auth.js setup with the Google provider |
| `access.ts` | Rules: is sign-in on, who may sign in, error messages |
| `user.ts` | `currentUser()`: the signed-in email and name, for pages and API routes |
| `actions.ts` | The sign-in, guest and sign-out buttons' server actions |
| `db.ts` | Opens the SQLite file and creates the tables |
| `vault.ts` | Encrypts and decrypts saved content |
| `saved-data.ts` | Save, list, open and delete audits, what-if audits and chats, always for one email |
| `account-session.ts` | Joins the signed-in person to the in-memory session and restores their saved audit |
| `session-store.ts` | The audit in memory while the app is in use |
| `components/SignInScreen.tsx`, `AccountMenu.tsx` | Sign-in screen; name and Sign out in the header |
| `components/PastChats.tsx`, `SavedAudits.tsx` | Past chats panel; saved audits list |

API routes: `src/app/api/chats` (list), `src/app/api/chats/[id]` (open, delete), `src/app/api/audits` (open, delete a saved audit), `src/app/api/account` (delete everything). `src/app/api/chat` saves each question and answer for signed-in users, and `src/app/api/parse-audit` saves each upload.

## Watch out

- The person's name and email never go into the AI prompt. Only the email reaches the database, as the key.
- Sign-in secrets go in `.env.local` only. Back up `.data/` if you want to keep saved chats when you move computers.
- To start fresh, stop the app and delete the `.data` folder.

## Tests

- `tests/auth.test.ts`: when sign-in turns on, the allowed-domain rule and the error messages.
- `tests/what-if-saved.test.ts` (throwaway database): the what-if audit survives a restart, is owner-only, is reused for a newer copy of the same record, and is deleted with its audit or all saved data.
- `tests/saved-data.test.ts` (throwaway database): saving and restoring audits, the 5-audit limit, chat history in order, one person can't open, add to or delete another's chat or audit, the database file holds no readable questions or audits, and Delete all my saved data.
