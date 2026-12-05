# Change of major (item 4)

**Owner:** unassigned · **Status:** planned

Today the app reads one audit, for the student's declared program.

## How to build it

1. **New major's requirements.** The easiest source is a "what-if" audit, which many degree audit systems can run for a program you're not in. Check whether myPAWS offers one. If it does, `src/features/degree-audit/parser` can read it as is.
2. **Compare.** Add `compare_programs` to `tools/index.ts` (the list is already wired into the chat): which finished courses still count, what's left, and how many extra credits or terms the switch adds. Reuse the credit projection in `src/features/degree-audit/tools/projection.ts`.
3. **Rules for switching,** like GPA minimums or deadlines by college, each with a source link, in `src/shared/policy/nu-curriculum.ts` (shared file, so in a pull request). Website search (item 7) can help find them.
4. **Tab.** Build `components/ChangeMajorTab.tsx`: pick a program, upload the what-if audit, see a side-by-side summary, and click "Ask about this switch" to open the chat. Tell Evan the component name.
5. **API route** if the tab needs one: `src/app/api/major/route.ts`.

## Watch out

A major change always needs the advisor or college to approve, so raise an advisor flag. Add a new flag type in `src/shared/escalations.ts` through a pull request.

## Tests

`tests/change-major.test.ts`: comparing the sample audit with itself shows nothing left to add.
