# Change of major (item 4)

**Status:** built

Compares the student's current degree audit with a **what-if audit** for the program they're considering, and answers three questions: which courses still count, what they'd have left, and whether the switch takes longer.

## How a student uses it

1. In Student Hub, open **My Degree Audit**, choose **Select a Different Program**, pick the college, major, degree and catalog year, and click **Run Different Program**. This doesn't change their declared program (Registrar's degree audit guide).
2. Save the what-if audit as PDF or HTML and upload it in the **Change of major** tool. With the sample audit open, **Try the sample what-if (Economics, BS)** loads a synthetic one.
3. The tab shows the comparison, and the chat under it answers questions about the switch with `compare_programs`.

## Files

| File | What it does |
|---|---|
| `compare.ts` | `comparePrograms(current, whatIf)`: matches every course attempt across the two audits, sorts it into *still counts*, *loses major credit* (now a general elective) or *already elective / NUpath only*, lists what the new program still needs, what the student would leave behind, and estimates extra SH. Pure function: no files, network or AI. `comparisonToolView` is the trimmed version the model sees. |
| `tools/index.ts` | The `compare_programs` chat tool. With no what-if audit it returns the myPAWS steps. Always raises the `CHANGE_OF_MAJOR` advisor flag. |
| `what-if-store.ts` | Keeps the what-if audit with the current audit: in memory (a `WeakMap` on the current audit object), and for a signed-in student also encrypted in their account (`what_if_audits`, next to the saved audit it was uploaded with), so it comes back after a restart. A newer upload of the same record reuses it; deleting the saved audit or all saved data deletes it. Signed out, it stays in memory only. |
| `components/ChangeMajorTab.tsx` | The tab: upload, comparison, and an embedded advisor chat. |
| `components/major-api.ts`, `types.ts` | Browser calls to `/api/major` and the shared response type. |
| `sample-what-if.ts` | Synthetic Economics, BS what-if audit for the sample student. Its requirements are illustrative, not the real catalog. |
| `what-if-steps.ts` | The myPAWS steps and the catalog policy link, shared by the tab and the tool. |
| `src/app/api/major/route.ts` | `GET` the comparison, `POST` a what-if audit (file, text, or `sample=1`), `DELETE` it. |

## How the estimate works

For each program: `estimated SH to finish = max(SH left on the total, SH the open program requirements need)`, counting 4 SH per course a requirement still needs and OR'd alternatives once. The difference between the two programs is the extra SH. It assumes in-progress courses finish and that open NUpath requirements are covered by courses taken anyway. DARS decides where courses really land; the new major's advisor confirms the plan.

## Guardrails

- The upload is rejected if fewer than half of its course attempts match the current audit (a different student's record), and the tab warns below 90%.
- Responses never include the student's name or NUID.
- What-if requirements have no `[§ID]` citations; the advisor names them in words and cites only the current audit.
- Every comparison raises the `CHANGE_OF_MAJOR` advisor flag, and so does any question about switching majors.

## Shared files changed (need a team review)

- `src/shared/types/chat.ts` and `src/shared/escalations.ts`: new `CHANGE_OF_MAJOR` flag and its message rule.
- `src/shared/policy/nu-curriculum.ts`: the existing *Declaring and changing majors* entry gets the flag and two keywords.
- `src/shell/MethodMenu.tsx`, `src/shell/AdvisorApp.tsx`: the tab is turned on and rendered (two lines).

## Tests

`tests/change-major.test.ts`: the sample compared with itself shows nothing left to add; BSBA → Economics sorts every course and requirement; a different student's what-if is caught; the tool, the advisor flag and answer verification.

## Ideas for later

- Save the what-if audit for signed-in users alongside their saved audit.
- College-specific change-of-major criteria (GPA minimums, deadlines) with source links, using the website search.
- Use the Husky Plan to turn the extra SH into a term-by-term plan.
