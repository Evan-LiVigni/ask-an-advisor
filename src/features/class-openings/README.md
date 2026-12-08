# Class openings

**Owner:** Evan · **Status:** working

Live seats and waitlists from Northeastern's own class search, and schedules built from the courses the degree audit still needs. A picked schedule goes into the student's **Husky Plan**, which the Degree audit tab draws.

## Where the data comes from

| Source | What it gives | Freshness |
| --- | --- | --- |
| **Banner** (`nubanner.neu.edu`, the "Browse Classes" search behind Student Hub) | Sections, CRNs, meeting times, campus, seats, waitlist, NUpath attributes | Live |
| **SearchNEU** (`searchneu.com/api/catalog`) | Instructor names (Banner's public search hides them); backup seats when Banner is down | Scraped on SearchNEU's schedule, can lag up to a day |

No account is needed for either. Banner wants a session that has picked a term:

1. `POST /term/search?mode=search` with `term=202730` gives the session cookies.
2. `POST /classSearch/resetDataForm` clears the session's last search.
3. `GET /searchResults/searchResults?txt_term=202730&txt_subjectcoursecombo=FINA3301,ECON1116&pageMaxSize=500…` returns every section of those courses in one call. `txt_attribute=NCER&txt_campus=BOS&chk_open_only=true` finds open sections by NUpath attribute.

For a course the catalog data can't check (mostly ones found by NUpath search), the schedule builder also asks Banner for the chosen section's prerequisites (`POST /searchResults/getSectionPrerequisites`) and registration restrictions (`POST /searchResults/getRestrictions`), with `/classSearch/get_subject` to turn subject names into codes. A course whose prerequisites the student hasn't met, or a NUpath-search section limited to other majors, is dropped and the options are rebuilt ("Can't register yet" in the course list). Other programs' capstones (CE) are never suggested, and CE and WI are only filled from the audit's own courses, since NUpath requires both in the major.

Only course codes, CRNs, term codes and attribute codes leave the server. Nothing about the student does; prerequisites are compared on the server.

## Files

| File | Job |
| --- | --- |
| `banner/client.ts` | Banner sessions (two per term at most), one request at a time per session, retries a session that lost its term |
| `banner/parse.ts` | Banner JSON → `LiveSection`; NUpath and campus codes |
| `banner/section-details.ts` | Banner's prerequisite and restriction popups → catalog-style prerequisite text and restriction lists |
| `eligibility.ts` | Judges a section against the student's courses and Husky Plan: prerequisites met, and not limited to other majors |
| `searchneu.ts` | SearchNEU client and parser (Sunday = 0 day numbers) |
| `service.ts` | Banner first, SearchNEU backup, 3-minute cache, instructor names, `bannerTermCode`, `defaultTerm` |
| `candidates.ts` | Courses worth scheduling: the audit's open requirements expanded against the catalog (`degree-audit/catalog-comparison.ts`), minus anything taken, in progress or already in the Husky Plan; NUpath gaps filled from Banner's attribute search |
| `scheduler.ts` | Picks clash-free sets of open sections toward the target credits, never two courses for a one-course requirement, then returns a few options that differ in a useful way (best for the degree, fewest days, later mornings, different courses, most open seats) |
| `api.ts` | What `POST /api/class-openings/schedules` does |
| `components/ClassOpeningsTab.tsx` | The tab: preferences, option cards, weekly grid, "Add to my Husky Plan", seat lookup |
| `tools/index.ts` | `check_class_openings` for the advisor chat |

Routes: `GET /api/class-openings/terms`, `GET /api/class-openings/sections?term=&courses=`, `POST /api/class-openings/schedules`.

## Husky Plan

`StudentContext.huskyPlan` (types in `src/shared/types/plan.ts`, helpers in `src/shared/schedule/husky-plan.ts`) holds one picked schedule per term. It is saved with the planning details, so a signed-in student keeps it with their saved audit. The Degree audit tab shows it in the semester-hour squares, the term ribbon, the NUpath tiles and next to each requirement it fills. The chat sees it inside `<student_context>`. Later terms treat earlier planned courses as planned prerequisites and won't suggest them again.

## Settings

`BANNER_URL`, `BANNER_MAX_SESSIONS` (default 2) and `SEARCHNEU_URL` override the defaults; you normally don't need them.

## Tests

`tests/class-openings.test.ts`, with saved Banner and SearchNEU responses in `tests/fixtures/class-openings/`.
