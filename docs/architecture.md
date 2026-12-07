# How the pieces fit together

## Folder map

```
ask-an-advisor/
├── src/
│   ├── app/                    Next.js pages and API routes (each route calls into one feature)
│   │   └── api/
│   │       ├── chat/           chat
│   │       ├── parse-audit/    degree-audit
│   │       ├── session/        auth (today's in-memory session)
│   │       └── policy/         chat
│   ├── shell/                  The page layout that holds the tabs, chat and past chats
│   ├── shared/                 Used by every feature; never imports from a feature
│   │   ├── types/              The audit and chat data shapes
│   │   ├── academic/           Course codes, term codes, SELECT FROM patterns
│   │   ├── catalog/            Course catalog and prerequisite logic
│   │   ├── policy/             Catalog-checked Northeastern rules
│   │   ├── llm/                Connection to the AI model (Ollama or Claude)
│   │   ├── server/             Settings and HTTP helpers
│   │   ├── tools/              The contract every advisor tool follows
│   │   ├── client/             Browser-side calls to the API
│   │   └── escalations.ts      The 8 situations that need a person
│   └── features/
│       ├── degree-audit/       Built: audit reader, progress view, planning tools, catalog comparison
│       ├── chat/               Built: advisor chat and answer checker. Planned: hand-off email (item 5)
│       ├── website-search/     Built: search over scraped Northeastern pages with RAG (item 7)
│       ├── auth/               Built: Google sign-in, saved audits and chats (item 1)
│       ├── transfer-credit/    Built: transfer credit checker (item 2); tab not on the page yet
│       ├── change-major/       Planned: change-of-major scenarios (item 4)
│       └── class-openings/     Planned: live open seats and waitlists from SearchNEU
├── pipeline/website-search/    Scraper notebook that collects pages for item 7
├── scripts/                    Command-line helpers (catalog import, parser check)
├── tests/                      Automated tests, one file per piece
└── docs/                       This file and screenshots
```

## How a question is answered

1. The student uploads their audit. `features/degree-audit/parser` reads it, checks its numbers, and removes the name and NUID.
2. The parsed audit is kept by `features/auth/session-store.ts` (in memory today, a database after item 1).
3. A question goes to `app/api/chat`, then `features/chat/engine.ts`.
4. `shared/escalations.ts` flags anything that needs a person.
5. The AI model calls tools from `features/chat/tool-registry.ts`, which gathers every feature's `tools/index.ts` list.
6. `features/chat/grounding.ts` checks every course code, credit figure and citation in the answer.
7. The answer goes back to the chat with its citations. After item 5, anything the checker can't confirm also emails an advisor.

## Plans and sketches

These live in Claude and are private until Evan shares them:

- [Team plan: what we have and what's next](https://claude.ai/artifact/3DXCLzH65P6wSEKVsa9Mtu)
- [Whiteboard: signed-in home screen](https://claude.ai/artifact/1fKJjaoNwU7qWr8KzYyjB9)
- [Whiteboard: how data flows through each piece](https://claude.ai/artifact/FXX2pqocE7Uf4WMRzS2oXp)
