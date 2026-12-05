# Sign-in and saved chats (item 1)

**Owner:** Evan · **Status:** planned

Today nothing is saved: `session-store.ts` keeps the uploaded audit in the server's memory for up to 60 minutes, and the chat lives only in the browser tab.

## How to build it

1. **Sign-in library.** Use one such as Auth.js. "Sign in with Google" or GitHub is easiest for a class project; Northeastern's own login would need university IT.
2. **Database.** SQLite (one file on the laptop) is enough for localhost. Three tables: users, audits (the parsed, de-identified audit) and chats (each question and answer).
3. **Swap the store.** Keep the functions `session-store.ts` exports today (`getSession`, `attachAudit`, `updateContext`, `destroySession` and the rest) so the API routes don't change, and back them with the database.
4. **Saved chats.** Add `src/app/api/chats/route.ts` (list, open, delete) and the past-chats panel on the right of the page (see `src/shell/README.md`).
5. **Delete my data.** A button that removes the user's audits and chats.

## Files to create here

| File | Purpose |
|---|---|
| `auth.ts` | Sign-in setup |
| `db.ts` | Database connection and tables |
| `saved-chats.ts` | Save, list, open and delete chats |
| `components/PastChats.tsx` | The past-chats panel |

## Watch out

- The README promises audits are never written to disk. Saving them breaks that promise: encrypt saved audits, keep the database file out of Git (add it to `.gitignore`), and update the README's privacy section.
- Sign-in secrets go in `.env.local` only.

## Tests

`tests/auth.test.ts` with a throwaway test database: save, list and delete a chat; one user can't open another's chat.
