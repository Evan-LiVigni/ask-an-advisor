# Transfer credit checker (item 2)

**Owner:** Michael · **Status:** framework built; tab ready for Evan to wire in

Answers "will this transfer, as what, and what does it do for my audit?" for courses taken elsewhere (summer, community college, near home), credit earned before Northeastern, AP/IB exams and study abroad. Every answer comes from Northeastern's public **Transfer Equivalency Database** plus the published transfer rules, says "likely", never "approved", and keeps the TRANSFER_CREDIT flag. When the tool can't be confident it drafts an email to the student's academic advisor.

## Where the data comes from

The database is the page students already use: `ugadmissions.northeastern.edu/transfercredit/TransferCreditEvaluatedStudent2.asp`. It has no login and no API, just one old form. The app posts the same three fields the page does:

| Step | Form fields | Returns |
|---|---|---|
| Institution list | `SiteEntered=True` | about 2,780 schools, exam boards (AP, IB, A levels...), study abroad and NU IN programs, each with a code (`011210` = Bunker Hill) |
| One school | `SiteEntered=FICE&FICE=011210` | its departments and every course on file |
| One department | `SiteEntered=TSeg&FICE=011210&tseg=ECO` | the results table: transfer course(s), NEU course(s), effective dates, NU Core, NUpath |

So a single course lookup costs 2 requests and a whole school about 30 to 80. The whole database would be tens of thousands of requests, which is why the app is **hybrid**:

1. **Saved copies first.** `transfer-data/` (written by `npm run import:transfer`, meant to be committed so the team shares one download) and `.data/transfer-cache/` (written by live lookups while the app runs; Git ignores it).
2. **Live site second.** Anything missing, or older than 120 days, is read live from the student's own computer and saved.
3. **Never guess.** If the site can't be reached, an older saved copy is used and the answer says how old it is. With nothing saved, the verdict is COULD_NOT_CHECK, with the database link and an advisor email.

The site sits behind a firewall (a `robots.txt` request was rejected), so requests go one at a time with a pause (0.8 s in the app, 1.5 s in the importer), and a "Request Rejected" page stops the run instead of retrying.

## How a check works

`service.ts` → find the school (`schools.ts`, nicknames like BHCC, BMCC, AP, IB) → match the course (`courses.ts`: "eco 201", "EC101" for BU's "CAS EC101", "AP Calc AB") → read its department (`database/lookup.ts`) → apply the rules (`rules.ts`) → audit impact (`audit-impact.ts`) → advisor email if needed (`handoff.ts`).

**Verdicts:** LIKELY_TRANSFERS, LIKELY_ELECTIVE_ONLY, DOES_NOT_TRANSFER (the database says NO TRANSFER / NO AP CREDIT), NOT_ELIGIBLE (grade, score, level or age), NOT_YET_REVIEWED (not in the database), NEEDS_REVIEW (dates or rows conflict), SCHOOL_NOT_FOUND, COULD_NOT_CHECK, NEED_MORE_DETAIL (ask which course). Each has a confidence, and `needs_person` is true for anything a person has to settle.

**Rules** (each reason in an answer names one; sources are in `rules.ts`):

| ID | Rule | Source |
|---|---|---|
| T1–T11 | Official transcript; 60 SH two-year / 80 SH total cap; C or higher (pass/fail doesn't transfer); no remedial, ESL, PE or military; most recent attempt; semester hours (quarter × 2/3); 10-year liberal arts and 5-year math/science limits; one semester to reconcile; unlisted = not reviewed; database is a guide; prior approval for continuing students | Rules printed on the database page |
| E1–E3 | AP 4 or 5; IB Higher Level 5+, Standard Level none; 32 SH exam cap | Admissions' 2026–2027 transfer credit policies |
| N1 | Transfer NUpath: up to 5 of requirements 1–8, never CE, EX, WD, WI | Catalog, NUpath |
| R1 | 64 SH must be earned at Northeastern | Catalog, universitywide requirements |

**Combinations** are handled the way the database lists them: at Bunker Hill, ACC101 alone is ACCT 1990 (elective) but ACC101 and ACC102 together are ACCT 1201, so checking ACC101 alone also says what taking ACC102 would earn.

**With an audit attached:** already has the equivalent (duplicate), which open requirements it could fill (DARS SELECT FROM lists, with `[§ID]` citations), which open NUpath attributes it carries within the five-attribute transfer limit, transfer SH left under the 80 SH cap, the 64 SH residency rule, and the 3 SH vs 4 SH gap when a 3-credit course replaces a 4 SH Northeastern course.

## Reverse search (find a school)

`find_transfer_equivalents` answers "Does Baruch have something that counts as ACCT 1201?" or "What at Bunker Hill would fill my NUpath DD / R09.3?". It is deliberately narrow:

- only the schools the student names (up to 5), or one small group: `cuny`, `boston-community-colleges`, `massachusetts-state-universities`;
- at most 5 results (10 if asked), at most 3 per school, direct equivalents before electives, current before expired;
- it reads the departments most likely to hold an equivalent first (ACCT → ACC, ACCT, ACG, BUS...) within a live budget, says how much of each school it searched, and offers "Save all of this school" for a complete search.

## Where it shows up

- **Chat tools** (`tools/index.ts`): `check_transfer_credit` and `find_transfer_equivalents`, picked up by the chat automatically. Each registers the database as a `[src:N]` source, so answers link to it and `grounding.ts` checks the citation.
- **Transfer tab** (`components/TransferTab.tsx`): quick-check form with result cards (verdict, equivalent, NUpath, rules, audit impact, source date), a collapsed reverse search, the advisor email editor (mailto or copy, nothing is sent automatically), and an embedded **Ask the advisor** chat (the same `ChatPanel` and engine) seeded with a question about the course just checked.
- **API** (`src/app/api/transfer/route.ts`): `GET ?q=` school type-ahead, `GET ?school=` course list, `POST` actions `check`, `find`, `save-school`.
- **Policy** (`src/shared/policy/nu-curriculum.ts`): new entries `transfer-equivalency-database`, `transfer-credit-limits`, `exam-credit`, so `lookup_nu_policy` finds them too.

**On the page:** the Transfer credit button in the Tools menu shows this tab (`src/shell/AdvisorApp.tsx`). Its chat uses its own question box id (`ask-transfer`), so it can sit beside the main chat.

## Commands

```bash
npm run import:transfer -- "Bunker Hill" Baruch AP IB      # named schools into transfer-data/
npm run import:transfer -- --starter                       # AP, IB and the three groups (about 30 schools)
npm run import:transfer -- --group cuny
npm run import:transfer -- --list                          # institution list only
npm run import:transfer -- --all --yes                     # everything: many hours; stop and rerun to resume
```

Departments saved in the last 120 days are skipped (`--max-age <days>` changes that, `--refresh` re-reads everything), so a stopped run picks up where it left off.

### Saved copy on GitHub (the "Transfer data" workflow)

`.github/workflows/transfer-data.yml` runs `--starter` on GitHub's servers on the 3rd of every month and commits `transfer-data/`, so nobody has to run the importer by hand. To run it now, or to add schools (for example ones near your home): GitHub → **Actions** → **Transfer data** → **Run workflow**, and list extra schools separated by commas. It saves whatever it read even when the site stops it early, and the next run continues from there. If a run fails with "firewall turned this request away", the site is blocking GitHub's servers: run `npm run import:transfer -- --starter` on a laptop and commit `transfer-data/` instead.

## Settings (`.env.local`, all optional)

| Variable | Default | Purpose |
|---|---|---|
| `TRANSFER_LIVE_LOOKUP` | on | `off` = saved copies only, never contact NEU's site |
| `TRANSFER_MAX_AGE_DAYS` | 120 | Saved copies older than this are refreshed when the site is reachable |
| `TRANSFER_DB_MIN_INTERVAL_MS` | 800 | Pause between live requests |
| `TRANSFER_DB_TIMEOUT_MS` | 45000 | How long to wait for one page (the importer waits 90 s) |
| `TRANSFER_DATA_DIR` / `TRANSFER_CACHE_DIR` | `transfer-data` / `.data/transfer-cache` | Where copies are saved |
| `TRANSFER_DB_USER_AGENT`, `TRANSFER_DB_URL` | | Overrides, mainly for testing |

## Tests

`tests/transfer-credit.test.ts` (16 tests) runs against `tests/fixtures/transfer/pages.ts`: pages in the exact markup the live site returns, with real rows for Bunker Hill, Baruch, Boston University and AP (rows marked "test row" are synthetic). It covers the README's original three cases (a C passes, a C- fails, an unknown school goes to Registrar review) plus combinations, AP/IB, course age, quarter hours, audit impact, saving and offline use, the firewall, reverse search limits, the advisor email, and grounding of a tool answer.

## Not verified yet / open questions for review

- **First live run.** The parser was built from responses captured from the live site on Dec 6–7, 2026, but the cloud workspace this was built in can't reach the site, so the first real request happens on a team laptop. Run `npm run import:transfer -- --list` first; if the firewall rejects it, the user agent or delay may need adjusting.
- AP/IB minimum scores come from Admissions' policy PDF, not the database; other exams (A levels, Abitur...) get MEDIUM confidence until we add their score rules.
- The 60 SH two-year cap uses the school name ("Community College") to guess the school type.
- Ideas to discuss: a per-student "my schools" list for reverse search, sharing a starter `transfer-data/` in the repo, the advisor email going through Evan's hand-off (item 5) when it exists.
