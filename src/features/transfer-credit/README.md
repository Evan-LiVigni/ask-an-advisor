# Transfer credit checker (item 2)

**Owner:** unassigned · **Status:** planned

Today the app only sends transfer questions to an advisor (the TRANSFER_CREDIT flag in `src/shared/escalations.ts`). The policy file stores one transfer rule so far: a minimum grade of C.

## How to build it

1. **Rules.** Add the catalog's transfer policies to `src/shared/policy/nu-curriculum.ts` (a shared file, so in a pull request the team sees), each with a link to its catalog page. Website search (item 7) can help find them.
2. **Equivalency list.** A data file of "course at another school, matching Northeastern course", such as `data/equivalencies.csv` in this folder. Start with a few schools.
3. **Tool.** Add `check_transfer_credit` to `tools/index.ts` (the list is already wired into the chat). Given a school, course, grade and credits, it returns "likely eligible", "not eligible" with the reason, or "needs Registrar review".
4. **Tab.** Build `components/TransferTab.tsx`: a short form (school, course, grade) and the result. Tell Evan the component name so he can add it to the page.
5. **API route** if the tab needs one: `src/app/api/transfer/route.ts`.

## Watch out

Only the Registrar decides transfer credit. Every answer keeps the TRANSFER_CREDIT flag and says "likely", never "approved".

## Tests

`tests/transfer-credit.test.ts`: a C passes, a C- fails, an unknown school returns "needs Registrar review".
