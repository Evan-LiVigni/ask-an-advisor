# Class openings (new)

**Owner:** unassigned · **Status:** planned

Answer "Is FINA 3301 still open in Spring?" with each section's open seats and waitlist, pulled live from [SearchNEU](https://searchneu.com) when the student asks.

## How to build it

1. **Client** (`searchneu.ts` in this folder). SearchNEU's public API:
   - `GET /api/catalog/terms` lists terms. A term code is the term plus its part, such as `2027301`.
   - `GET /api/catalog/courses?term=<code>&subject=FINA&courseNumber=3301` finds the course.
   - `GET /api/catalog/courses/<id>/sections` gives each section's CRN, instructor, seats, waitlist and meeting times.
2. **Short cache.** Keep each answer for a few minutes so repeat questions are fast and SearchNEU isn't hit every time.
3. **Tool.** Add `check_class_openings` to `tools/index.ts` (the list is already wired into the chat). Input: course code and term. Output: one line per section (CRN, days and times, seats left, waitlist) and the time it was checked. The tool waits on the network, so its `run` returns a Promise; `runTool` handles that.
4. **Optional panel.** `components/OpeningsPanel.tsx` beside the audit, for the courses the student still needs. Tell Evan the component name so he can add it to the page.

## Watch out

- SearchNEU is a student-run project, not the Registrar, and refreshes on its own schedule. Always show the time checked and point to Student Hub for registration.
- Use only course codes from the audit or the question. Never send the student's name or NUID.
- If SearchNEU doesn't answer, say so and point to Student Hub rather than guessing.

## Tests

`tests/class-openings.test.ts` with a fake `fetch`: parses sections, uses the cache on a repeat ask, and reports clearly when SearchNEU is down.
