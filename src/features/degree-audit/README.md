# Degree audit and planning

**Owner:** unassigned · **Status:** built

Reads a myPAWS degree audit (PDF, HTML or text), checks that its numbers add up, removes the student's name and NUID, and powers the progress view and the planning tools.

| Folder or file | What it does |
|---|---|
| `parser/` | Turns the audit file into a `ParsedDegreeAudit` (`index.ts` is the entry point) and runs 8 reconciliation checks |
| `tools/` | `get_remaining_requirements`, `calculate_credit_projection`, `check_course_prerequisites`, `get_credit_summary`. The list in `tools/index.ts` is picked up by the chat automatically |
| `components/` | The upload screen and the progress view |
| `sample-audit.ts` | The synthetic sample audit used by the app's "Try the sample audit" button and the tests |

Check a real audit before relying on it: `npm run verify:parser -- path/to/audit.pdf`.

Tests: `tests/parser.test.ts`, `tests/tools.test.ts`, `tests/prereq.test.ts`.
