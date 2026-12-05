# Chat and advisor hand-off (item 5)

**Owner:** Evan · **Status:** chat built; hand-off email planned

The advisor chat: it takes a question, flags anything that needs a person, lets the AI call tools, checks every course code, credit figure and citation in the answer, and streams it back.

## Files

| File | What it does |
|---|---|
| `engine.ts` | Runs one chat turn: flags, model, up to 8 rounds of tool calls, answer check |
| `prompt.ts` | Builds the system prompt (stable part is cached) |
| `context.ts` | The de-identified audit view the model sees |
| `grounding.ts` | Checks the answer's course codes, credits and [§R..] citations |
| `tool-registry.ts` | Gathers every feature's `tools/index.ts` list. Nobody needs to edit it to add a tool |
| `policy-tool.ts` | The `lookup_nu_policy` tool |
| `suggestions.ts` | Starter questions for the chat |
| `citations.ts`, `components/ChatPanel.tsx` | The chat window and its citation chips |

Advisor flags live in `src/shared/escalations.ts`, because tools in other features raise them too.

## Planned: advisor hand-off email

1. Decide what sends an email: the answer checker can't confirm something, a tool returns NO_DATA, the AI fails, or the student clicks **Ask a real advisor**.
2. Add `handoff/notify.ts` using Nodemailer and a Gmail app password. Settings go in `.env.local` (see the commented lines in `.env.example`).
3. Call it at the end of `runAdvisorTurn` in `engine.ts`, right after `verifyAnswer`.
4. Tell the student in the chat that an advisor was notified.
5. Send at most one email per chat per hour.

The email holds the question, why it was flagged, the AI's answer and the program name. Never the student's name, NUID or full audit.

## Web page citations

`search_university_pages` (from `src/features/website-search/`) numbers each passage it returns for the turn. The answer cites them as `[src:3]`; the engine sends the list to the browser as a `sources` event, `ChatPanel` turns each `[src:N]` into a numbered link and lists the cited pages under the answer, and `grounding.ts` flags any number the search never returned.

`runTool` is async because a tool may wait on a service (the search asks Ollama to embed the question). Tests for tools that answer right away can use `runToolSync`.

## Tests

`tests/advisor.test.ts` and `tests/ollama.test.ts`. Add `tests/chat.handoff.test.ts` with a fake mailer that records instead of sending.
