# Working on Ask an Advisor

The app is split so each person builds in their own folder. If everyone stays in their lane, the pieces snap together without merge conflicts.

## Your folder

| Piece | Your folder | Your API route | Owner |
|---|---|---|---|
| Chat and advisor hand-off (item 5) | `src/features/chat/` | `src/app/api/chat/` | Evan |
| Website search with RAG (item 7) | `src/features/website-search/`, `pipeline/website-search/` | none (it's a chat tool) | Evan |
| Sign-in and saved chats (item 1) | `src/features/auth/` | `src/app/api/auth/`, `src/app/api/chats/` | Evan |
| Page layout | `src/shell/` | | Evan |
| Transfer credit checker (item 2) | `src/features/transfer-credit/` | `src/app/api/transfer/` | michaeln1106-wq |
| Change of major (item 4) | `src/features/change-major/` | `src/app/api/major/` | WilliamHuang512 |
| Class openings (Banner + SearchNEU) | `src/features/class-openings/` | `src/app/api/class-openings/` | Evan |
| Degree audit and planning (built) | `src/features/degree-audit/` | `src/app/api/parse-audit/` | Unassigned |

Rules of the road:

- **Edit only your own folders.** If you need something from another feature, ask its owner, or import it without changing it.
- **`src/shared/` is everyone's.** Change it only in a pull request that the whole team can see, because every feature depends on it.
- **Shared code never imports from a feature.** Features can import from `src/shared/`, but not the other way around.

## Adding a tool the AI can call

Every feature has a `tools/index.ts` that exports a list. Add your tool to **your own** list and the chat picks it up automatically. You never edit `src/features/chat/tool-registry.ts`.

```ts
// src/features/transfer-credit/tools/index.ts
import { toolFailure, type AdvisorTool } from '@/shared/tools/types';

export const transferCreditTools: AdvisorTool[] = [
  {
    label: 'Checking transfer credit',          // shown in the chat while it runs
    personal: true,                              // true if it needs the student's audit
    definition: {
      name: 'check_transfer_credit',
      description: 'What the tool does and when the AI should call it.',
      input_schema: { type: 'object', properties: { course: { type: 'string' } }, required: ['course'] },
    },
    run(input, ctx) {
      if (typeof input.course !== 'string') return toolFailure('course is required.');
      return { ok: true, result: { /* ... */ }, summary: 'One short line', escalations: [] };
    },
  },
];
```

Tools are plain functions over the audit and data files: they never call the AI model. Two features can't use the same tool name; the app refuses to start if they do.

Two optional extras, for state the model might not know about (see `src/features/change-major/tools/index.ts`):

- `turnNote(ctx)` returns one line for this turn's prompt, such as "a what-if audit is loaded", or null.
- `autoRun(question, ctx)` returns the tool's input when the question plainly needs it, so the chat runs it before the model answers (small local models sometimes skip the call and guess), or null to leave it to the model.

## Adding a tab

The page will have tabs on the left (degree audit, change of major, transfer credit), the chat in the middle and past chats on the right. Build your tab as one component in your feature's `components/` folder, such as `src/features/transfer-credit/components/TransferTab.tsx`, and tell Evan the component name. He wires it into `src/shell/`.

## Branches and pull requests

1. Pull the latest `main`, then make a branch named after your piece: `git checkout -b transfer-credit/equivalency-list`.
2. Commit small steps with clear messages.
3. Before you push, run `npm run check` (types and tests). GitHub runs the same checks on every pull request.
4. Open a pull request into `main` and ask a teammate to look it over.

## Tests

Put tests in `tests/`, named after your piece: `tests/transfer-credit.test.ts`. They use Node's built-in test runner (`import { test } from 'node:test'`); copy the style of `tests/tools.test.ts`. Never call the real AI model in a test: use the fake model server in `tests/ollama.test.ts` as the pattern.

## Never commit

- Real degree audits. Only the synthetic sample audit belongs in the repo.
- API keys or passwords. They go in `.env.local`, which Git ignores.
- `node_modules/` or `.next/`. Everyone runs `npm install` to get packages.
