# Known defects

**Last Updated**: 2026-12-29

Live defect ledger. The 21 entries below are still actionable: 15 are open
code, behavior or coverage findings; 6 need measured evidence or a Level-5
ruling before code is safe to write. Closed and fixed entries remain as a
compact index because older records still name their defect numbers. Git keeps
the detailed history that was removed from this working copy.

Non-authoritative working material (`CLAUDE.md` section 3). Nothing here is a
decision. Current project behavior belongs in `docs/` (Guardrail #4).

| # | Defect | Level | Status |
| --- | --- | --- | --- |
| 2 | The faithfulness thresholds have no labelled error rate | 5 | **OPEN - no labels and no labelling tool; measuring it needs a new instrument** |
| 15 | A stage that did not run and a stage that took no time arrive as the same zero | 3 | CLOSED 2026-08-27 (PR #180) |
| 16 | The truncation-gap detector has never been fed, and the run pays twice for the answer | 5 | CLOSED 2026-08-27 |
| 17 | Two different word counters share one string and read as truncation | 5 | CLOSED 2026-08-27 |
| 18 | The truncation flag still cannot fire, now for a different reason | 5 | CLOSED 2026-12-27 - the flag reads `Article.truncated` |
| 19 | A summarize call that failed on its reply reports no cost at all | 2 | CLOSED 2026-09-13 (PR #657) |
| 20 | The `publishing` group dirties a file the build fingerprint hashes, so it can never certify its own build | 2 | CLOSED 2026-09-13 (PR #660) |
| 21 | A test walked every published telemetry shard, and it was the only thing reading them back | 2 | CLOSED 2026-09-13 |
| 22 | The same story publishes several times in one day, and each copy says only one source carried it | 3 | CLOSED 2026-09-14 |
| 23 | The canary day records no settings, so nothing renders the rules that say a setting moved | 2 | **OPEN - the pure module is tested; the page is not** |
| 24 | `failed_field` costs a cell on every row and answers nobody | 5 | CLOSED 2026-12-27 (PR #2860 dropped the column) |
| 25 | `host_model` is a column nothing fills, and two rulings disagree about whether it should | 5 | CLOSED 2026-10-04 - the council record rationale ([llm-council.md](../docs/architecture/publishing/llm-council.md#the-venue-files-the-row-not-the-tenant)) keeps machine details out of each row |
| 26 | The settlement-key check reads one constant twice, so it cannot see a key lose a cell | 2 | **OPEN - every keyed ledger is exposed** |
| 27 | The decode stamp excludes the grammar but not the schema | 3 | CLOSED 2026-12-27 - no decode stamp remains |
| 28 | The one-at-a-time guard tells the operator the wrong verb | 1 | CLOSED 2026-12-27 - the guard is deleted |
| 29 | A shard is called a `unit` in the council's workflow | 1 | **OPEN - one borrowed word replaced by another** |
| 30 | A third spelling of the vector norm lives in the canary builder | 1 | CLOSED 2026-12-26 (PR #2836; the TypeScript builder computes no norm of its own) |
| 31 | The council's selection artifact is named for one date and carries several | 1 | **OPEN - cosmetic today, wrong the day somebody reads the name** |
| 32 | The console reads the score ledger raw, so the newest day counts twice | 2 | CLOSED 2026-09-23 |
| 33 | The console reads the machine ledger raw, so every job counts twice and one copy has no machine | 3 | CLOSED 2026-09-27 |
| 34 | `donut_thickness_px` is a knob nothing reads | 1 | CLOSED 2026-09-27 |
| 35 | The chart loading flag flips at import, so the waiting sentence goes while the box is still empty | 2 | CLOSED 2026-09-27 |
| 36 | The band above every console route calls every run written in two halves unreadable | 2 | CLOSED 2026-12-27 - the band settles host rows by key first |
| 37 | Two colours of the dark chart ramp look the same, so two machines read as one | 2 | **OPEN - one colour to pick, then every pair measured again** |
| 38 | The machine colours go to the first machines by an arbitrary key, not to the most-placed ones | 2 | CLOSED 2026-09-30 |
| 39 | The run-counter records name no machine, so the Hardware route counts 10 machines where there are 8 | 3 | CLOSED 2026-09-30 |
| 40 | The canary never writes a job in two halves, so no built page tests the merge | 2 | CLOSED 2026-10-12 - production probe and clock replay in the native canary |
| 41 | Span sentences print "in these 1 days" at the one-day window | 1 | **OPEN - one rule for a count and its noun** |
| 42 | The processor-share tiles print "under 1%" past their own bottom edge | 1 | CLOSED 2026-12-29 - the processor tile surface was removed |
| 43 | A section that follows the days control changes height and moves the page under the reader | 2 | **OPEN - one layout rule, not a fix per panel** |
| 44 | One hatch means two things on the console: no reading, and time counted twice | 2 | CLOSED 2026-10-12 - the run timeline uses a solid two-pixel overrun rule |
| 45 | A change to `Panel.svelte` does not buy the console tests on a pull request | 2 | CLOSED 2026-10-12 - shared-frame selector and independent truth-table cases |
| 46 | `DateSeries` cannot draw the settings-change rule that gate 6 asks of every trend | 2 | CLOSED 2026-10-12 - dated rules and explicit unavailable provenance |
| 47 | The Pipelines route draws no panel ids, so the pictures and gates reach 15 panels, not 26 | 2 | CLOSED 2026-10-12 - all twelve configured Pipelines panels carry ids |
| 48 | GitHub stamps its squash merges in local time, `+02:00`, not UTC | 1 | **OPEN - one account setting to try, then one merge to read** |
| 49 | The local test selector sends a backend test helper to every frontend group | 2 | **OPEN - two patterns in the selector and their truth-table cases** |
| 50 | A publisher link on the home page named a story the page did not draw, so a news run's site build failed | 2 | CLOSED 2026-09-30 (PR #1168) |
| 51 | The canary builder's score-key step aborted at exit, after printing its whole answer | 2 | CLOSED 2026-10-13 (PR #1592) - 836 Gate 4 runs had no aborts, wrong answers or other exits; all five engine calls kept the thread count at 5 |
| 52 | Reading one month of a packed ledger downloads every month file of its year | 3 | **OPEN - costs nothing until a compaction runs live** |
| 53 | The `traces` upkeep task cannot date eight old trace files, so it never deletes them | 2 | CLOSED 2026-12-27 (PR #2683 deleted the eight files) |
| 54 | The first squash that rewrites history may not fit in its 30-minute job | 2 | CLOSED 2026-12-27 - the squash ran on 2026-11-29 |
| 55 | The query-door page names a deleted test, so nothing may hold the rule it states | 2 | CLOSED 2026-10-23 (the fixed panel-query test holds the rule) |
| 56 | A byte-range test counts a correct 304 as a failure | 1 | FIXED 2026-10-06 (PR #1354) |
| 57 | A day page stopped drawing during a browser test, and the test waited three minutes for it | 2 | CLOSED 2026-10-10 (PR #1526; the test driver visits each visual article without the page animation clock) |
| 58 | A ledger test expects an order for two runs written in the same millisecond | 1 | CLOSED 2026-10-09 (plan 60 row 44) |
| 59 | Reading named days of a door ledger lists every raw day folder the ledger holds | 2 | CLOSED 2026-12-27 - the reader is deleted |
| 60 | On open, the data explorer fetches each chosen ledger's three indexes twice | 1 | CLOSED 2026-10-08 (PR #1435) |
| 61 | Three backend command lines stamp log records in local time | 1 | FIXED 2026-10-10 (plan 60 row 46, PR #1525) |
| 62 | In a worktree with no `.venv`, the test launcher hands its inner run a Python it then refuses | 1 | **OPEN - hand the inner run a full path; until then, set `IDHAZH_PYTHON`** |
| 64 | The canary's telemetry step refuses a repository path spelled with a short name | 1 | CLOSED 2026-12-27 - the step is deleted |
| 65 | A retention task run over a person's range that finds nothing ends not-due | 1 | CLOSED 2026-10-10 (PR #1524) |
| 67 | A browser test of a summary with a paragraph break failed once, and passed when run again | 2 | **OPEN - one failure seen; make it come back before changing code** |
| 68 | The merge line's hold has no floor on its pair count, so one pair can hold a run | 2 | CLOSED 2026-12-27 - PR #2112 replaced that hold; the new one has a floor |
| 69 | A re-run of a day that predates fragments may record a line it did not use | 5 | **OPEN - reasoned, not measured; measure the preserved day and its run record before any contract decision** |
| 70 | The raw-listing test does not check the value included in the built site | 2 | CLOSED 2026-10-23 - the raw-day site path was retired |
| 71 | The canary uses one model, so the model-swap plots have no browser parity case | 2 | **OPEN - record a model swap in the canary and check the drawn points** |
| 72 | A chart test excludes all reader pages when the worktree name contains console | 1 | CLOSED 2026-12-29 - the path filter no longer exists |
| 73 | The manifest shard count can differ from the dispatched worker matrix | 5 | CLOSED 2026-10-12 (PR #1588) |
| 74 | A stale-payload test assumes its scratch folder is outside the repository | 2 | CLOSED 2026-12-27 - the test and the error are deleted |
| 75 | A full re-run that plans again leaves the earlier plan's rows under the same run id | 5 | **OPEN - reasoned, not measured; first count the run ids with run-plan rows from attempt 2 or later** |
| 76 | Quiet tokenizer loading leaves a later diagnostic writing to a closed stream | 2 | **OPEN - reproduce the retained logging sink and repair its lifetime without changing token policy** |
| 77 | Feed failures has shown no article-fetch failure since 2026-12-09 | 3 | **OPEN - read them from `rejected-articles` and choose what counts as a fetch that succeeded** |
| 78 | Source retirement evidence counts down to a rule nothing applies | 2 | CLOSED 2026-12-29 - the panel now explains the historical rule |
| 79 | No article can be tagged `war` | 3 | **OPEN - narrow the definition, then read its floor again** |
| 80 | The personal-freedom stance question reads badly as a chart heading | 5 | **OPEN - reword it only with a paired re-label that holds** |
| 81 | The stance questions barely answer, and the borders one leans Nationalism | 5 | **OPEN - hand-label a sample before changing any wording** |

## 81 - The stance questions barely answer, and the borders one leans Nationalism (OPEN)

**The Stances panel on `/console/voices/classification/` charts only the borders
question, and nearly every side it shows is Nationalism.** In the packed
item-health days 2026-12-14 to 2026-12-25 (8,566 published articles), 2,570 took a
side on borders, 2,510 of them (98%) Nationalism. The change and state-power
questions drew 4 sides each, and economic power and personal sphere drew none. The
2026-12-27 runs match: 116 of 300 articles Nationalism, 2 Globalism, and 1 side on
the other four questions together.

A title-only read of that day's Nationalism labels finds articles with no borders
position, among them a robotaxi ride review (`article-2sq091js7rjyv5sz`) and a
film-studio interview (`article-2wta6zvh9rsjrchv`).

**Cause not measured.** The estimate is that the model reads any story naming a
country as Nationalism. Hand-label one sample on each question and measure the
error, then change a definition or the classification prompt only if a paired
re-label holds, as for defect 80. Andre sets the sample and the tolerance.

## 80 - The personal-freedom stance question reads badly as a chart heading (OPEN)

**The Stances panel heads each chart with the exact question the model is asked**,
and the axis `stance-on-personal-sphere` in `config/taxonomy.json` asks "Private
life off-limits to states and companies?". A new heading alone would show a
question the model was never asked, so the question itself has to change, and it
reaches the classification prompt.

**Candidate question: "Personal freedom or community rules?"** Before it merges,
measure the run-to-run spread of one sample of articles under one wording, then
re-label the same sample under the old and the new wording. The change holds only
if the stance answers and the share of articles that take a side move no more than
that spread. Andre sets the sample and the tolerance first.

## 79 - No article can be tagged `war` (OPEN)

**`war` keeps the group floor of 0.84, which no article has reached**, so the Tags
chart never shows war news. None of the 600 article rows the 2026-12-27 runs
filed carried the tag, while 34 carried another. Book and film pieces scored as
high as war stories, so no floor separates them
([classification](../docs/concepts/classification.md)).

**Candidate fix: narrow the definition in `config/taxonomy.json`** so books, films
and other pieces about a war fall outside it, then read its floor again from a new
table of its highest-scoring articles.

## 77 - Feed failures has shown no article-fetch failure since 2026-12-09 (OPEN)

**The article row of the failures panel on `/console/voices/` reads item-health
rows at stage `fetch`** (`feedsFailedQuery` in
`frontend/src/lib/console/queries/voices.ts`). Item-health holds 19 to 55 of them a
day from 2026-12-01 to 2026-12-08 and none from 2026-12-09 to 2026-12-27. The
planner records article fetch failures in its `rejected-articles` ledger instead:
1,418 on 2026-12-25 alone, 1,353 of them HTTP errors. So over a window after
2026-12-08 the panel draws feeds alone and reads as if no article fetch failed.

**Candidate fix: read article failures from `rejected-articles`**, the rows that
carry a `fetch_failure`, which the browser may already read
(`config/ledgers.json`). That ledger holds only refusals, so the panel also has to
choose what counts as a fetch that succeeded, or it cannot draw a clean tile.

## 76 - Quiet tokenizer loading leaves a later diagnostic writing to a closed stream (OPEN)

**Tokenization can succeed while its advisory diagnostic writes to a closed
stream.** The first Transformers import inside quiet resource loading can retain
the redirected devnull sink after that sink closes. In fresh processes,
`resources.source_offsets` and explicit-window planning reproduce the nonfatal
closed-stream `ValueError`; `resources.token_count` uses `verbose=False` and
does not emit it. This is not an assembled-input refusal or a live model/API
failure.

The recorded source is `'  The garden opened on Monday.\n'` repeated 100 times.
The producer is `unieval/load_unieval_resources.py`, through
`shared/quiet_model_output.py` and `unieval/plan_unieval_windows.py`, under
`services/summary_evaluator/src/summary_evaluator/`. Fresh-process receipts were
preserved during PR #1974 on archived base
`aa568d2d9b7ce3fbdc9bfba676722338bfd72d45` and candidate
`250809942fc9f0c3731e69623a79bc6e0a7d2143`; that PR did not introduce or repair
the defect.

**Execution row 76.** Scope: repair the retained diagnostic stream lifetime
structurally, not by suppressing all warnings. Files:
`services/summary_evaluator/src/summary_evaluator/shared/quiet_model_output.py`,
`services/summary_evaluator/src/summary_evaluator/unieval/load_unieval_resources.py`
only if its loading boundary needs correction, and a focused
`services/summary_evaluator/tests/test_quiet_model_output.py` regression. Check
the named dependants `unieval/load_unieval_resources.py` and `hhem/load_model.py`.
Oracle: a fresh process performs actual quiet loading followed by source
offsets and explicit-window planning; legitimate diagnostics use a live, safe
stream without a closed-stream error, while tokenization and complete planning
remain unchanged. Use the pinned tokenizer/sentence resources prepared by the
[native gate guide](../docs/how-to/run-the-gates.md#independent-python-service-contracts);
tests use minimal generated input, no internal mocks, new disk fixtures,
network or model weights. Preserve body-free logging, token allowances,
metadata, prompts, source modes and non-truncating behavior. Status: OPEN;
the known-defects execution maintainer takes this row separately from UniEval
API simplification.

## 75 - A full re-run that plans again leaves the earlier plan's rows under the same run id (OPEN)

**"Re-run all jobs" keeps the GitHub run id, so a re-run on the same UTC day
plans again under the same run id.** The new attempt's plan job files a second
plan for that run, and the ledger door keeps the highest attempt of each
writer, so every later job of the attempt reads the new plan. The new plan can
be smaller, because the published ledger now refuses what the first attempt
published, so its fan-out can start fewer workers. The machine and article rows
that the first attempt's other workers filed stay under the run id, because the
new attempt filed nothing for those shards. Reasoned from the code, not
measured: the run id is the plan's date and the GitHub run id
(`services/feed-ingest-plan/src/resolve-run-context.ts`), and the ledger keeps
each work unit's latest attempt
(`packages/ledger-file-writer/src/settle/keep-latest-attempt-per-unit.ts`).

**One consequence is visible and one is silent.** When the new attempt
assembles, the run records the new plan's shard count, so Hardware, and on the
newest day the band above every console route, see more shards reporting than
the run recorded and refuse it. When the new attempt stops before assembly, its
workers' rows replace the first attempt's for the shards it reached, the record
keeps the first count, and the run reads as one run made of two plans.

**The first step is one count, not code.** Count the run ids whose run-plan
rows carry an attempt of 2 or later, over a named window of days: one ledger,
named days, and the door's own `attempt` cell. That count prices this defect
before anyone designs a fix.

**A run id of its own for each re-run that plans again is the candidate
structural fix. It is an option for a later maintainer ruling, not a decision.** It
would change the run identity that every ledger and `run.json` carry, which is
why this defect is level 5. Recording the plan's attempt beside the shard count
and reading only later rows was set aside on 2026-10-12, because it still
misreads an attempt that stops before assembly.

Found by Fowler's review of defect 73 and filed on 2026-10-12 with the maintainer's
ruling on that defect.

## 71 - The canary uses one model, so the model-swap plots have no browser parity case (OPEN)

`frontend/scripts/canary-day/` writes the same summarizer model into every run
(`declare-canary-runs.ts`) and the same model id into every score row
(`file-scores.ts`). The model route derives swap
rows only when adjacent days name different models. Its `modelDays` and
`modelSwaps` plot preparation therefore has no model-swap browser case.
The canary's changing prompts exercise pipeline-change rules, not model swaps.

Record two model identities across the canary days, then check the model route's
drawn points, swap dates and readouts against the fixture at more than one window
size. Preserve the settings-change fixture and account for other browser specs
that consume the same canary. This changes shared test data, not production
models or their selection policy.

Verified against main on 2026-10-10 while retiring the completed read-cost plan.

## 69 - A re-run of a day that predates fragments may record a line it did not use (OPEN)

**`publishDigestDay` keeps the published day unchanged when its previous
`digest.json` predates run fragments, but still writes the selected floor to
the new `run.json`.** The branch is in
`backend/digest-publication/src/publish-digest-day.ts`: it keeps the previous
day, then builds the new run record with `same_story_floor_applied` taken from
this run's story grouping. Reasoned from the code, not measured. No such day is
the newest published day.

**The smallest measurement is one generated two-run case.** First build a day
with a known `same_story_floor_applied` value and its matching digest. Then
make the next run take the `predatesFragments` branch with the adaptive switch
enabled and a different selected line. Compare the digest before and after,
then compare the new run record's `same_story_floor_applied` with the value
that built the preserved digest. This establishes whether the new persisted
record names a line the day did not use.

**The possible consequence is persisted meaning, not a missing field.** If the
measurement confirms the mismatch, the existing `RunRecord` value would say
that a preserved day was grouped at a floor it never used. Any correction to
that persisted meaning must stop at Table C, C1 for contract review; this entry
does not choose a fix, change backend code or change a shape.

Found in plan 62's row L52 follow-up 4, while recording #1469's findings, and
filed on 2026-10-09.

## 67 - A browser test of a summary with a paragraph break failed once, and passed when run again (OPEN)

**One browser test found no story drawn as two paragraphs, once.** "A summary
with a paragraph break is drawn as two paragraphs"
(`frontend/tests/item-card.spec.ts`, line 318), in the `reader` project,
failed in CI run 37779056528, attempt 1, at 12:49 UTC on 2026-10-08, in the
checks of #1431 (browser job 113317369182). The page drew stories, so the
check at line 334 passed, but none of them drew more than one paragraph, so
the check at line 336, "the canary story with a break drew one paragraph",
found none where the canary gives exactly one. A re-run of the job, attempt 2
(job 113323035071), passed. #1431 changed the cost of one article on Hardware
(`frontend/src/lib/console/machine/article-cost.ts`), two console specs, one
docs page and plan 62. It did not touch that spec, or
`frontend/src/lib/components/DigestItem.svelte`, which draws each paragraph of
a summary.

**Doing nothing costs a red browser job each time it comes back, and a
re-run.** How often that is, nobody knows: it has been seen once. The run's
trace is in its `playwright-traces` artifact, which expires on 2026-10-15.

**The next move is a worker's: make the failure come back where it can be
watched.** Run this one test in the `reader` project a few hundred times with
Playwright's `--repeat-each` on a canary build, and read the trace of a run
that fails: it shows whether the story with a break had not been drawn yet,
or was drawn as one paragraph. The spec's `open` waits for the page to load
and for its theme, not for every story, so check the first case first. A
raised timeout or a retry would hide the cause, not explain it (CLAUDE.md
Guardrail #5). Level 2 - the fix may be in `DigestItem.svelte`, which every
reader sees, rather than in the test.

Found in the checks of plan 62's row L37 (#1431), and filed on 2026-10-08.

## 62 - In a worktree with no `.venv`, the test launcher hands its inner run a Python it then refuses (OPEN)

**In a worktree with no `.venv`, `npm run test:changed` stops with "The
selected Python executable does not exist." whenever it selects a test
group.** `pythonPath` in `frontend/scripts/run-checks.ts` finds no `.venv` and
falls back to the bare name `python`, or `python3` off Windows. The launcher
hands that name to the run inside the test lock as `IDHAZH_PYTHON`, and that run
calls `pythonPath` again, which requires `IDHAZH_PYTHON` to name a file that
exists, and a bare name does not. So the fallback can never work. Plan 62's row
L20 met it on 2026-10-07.

**Doing nothing costs a stopped check in every worktree without a `.venv`, and
the time to find out why.** The workaround is to set `IDHAZH_PYTHON` to the
full path of a Python, or to set up `.venv` first, as
[run-the-gates.md](../docs/how-to/run-the-gates.md#set-up-the-backend-environment)
says. [gates-and-builds.md](../docs/reference/agent-notes/gates-and-builds.md)
carries the symptom and the workaround where an agent looks for them.

**The next move is a worker's: hand the inner run a full path.** One way is for
the fallback to ask that Python for its own path, `sys.executable`, before it
hands the path on. Level 1 - one function of the test launcher, and a wrong
version stops the first check that uses it.

Found by plan 62's row L20 (#1371), and filed on 2026-10-07.

## 52 - Reading one month of a packed ledger downloads every month file of its year (OPEN)

**A gardener task that reads one month file downloads every month file of that
year.** A month file is `state/compact/<ledger>/monthly/<YYYY>/<MM>.parquet`, so it
sits in its year's folder beside up to eleven others. Since #1173 an upkeep shard
downloads only what its tasks read, and it widens its checkout by whole folders,
so a step that opens one month file fetches the whole year folder: up to twelve
files where it needed one. The extra counts against the shard's 128 MB
`max_downloaded_mb` alarm. A month of the scores ledger was about 3.5 MB in
September 2026, so a full year folder of it is about 40 MB, an estimate. It costs
nothing today: every compaction is report-only, and on 2026-09-30 `main` held 146
day files and no month file. It starts when a compaction runs live and a task
reads a month it packed, such as the census summary, `telemetry-aggregate`, whose
first month falls due about late 2027 (an estimate).

**The home is the month file's path.** The gardener page already names the fix:
give each month file a folder of its own, once the readings show the cost
([`docs/architecture/publishing/idhazh-gardener.md`](../docs/architecture/publishing/idhazh-gardener.md#what-a-shard-downloads)).
Plan 56's row 2 would pack a finished year's month files into one year file,
`state/compact/<ledger>/yearly/<YYYY>.parquet`, so the new path is chosen with that
layout in view. Level 3 - the compaction writes the path and the browser's ledger
reader reads it.

Found on 2026-09-30 by plan 50's row 14 (#1173), while its checkout was designed.

## 49 - The local test selector sends a backend test helper to every frontend group (OPEN)

**An edit to a backend test helper selects every group the local selector
knows**, where the backend test modules that import it would do.
`npm --prefix frontend run test:changed` takes its choice from `selectPaths` in
`frontend/scripts/test-scope.ts`, which knows a backend test module only as
`test_*.py` at most one folder below `backend/tests/`. A helper -
`backend/tests/conftest.py`, `backend/tests/contracts/__init__.py` or a file
under `backend/tests/support/` - matches no rule, so it falls to the last one,
"shared or unknown input; full coverage": the whole backend suite, all eight
frontend groups, and so a canary site build. A row that edits one helper is
asked to run the whole local suite for it.

**The home is `test-scope.ts`**: send a file under `backend/tests/` that is not a
test module to the backend group alone, since no frontend test or script reads
one, and add the case to the truth table in
`frontend/scripts/tests/test-scope.test.mjs`. Defect 45 changes the same file.
Level 2 - the truth table is the dependant to check.

Found on 2026-09-29 by the worker of plan 50's row 12, whose change edited one of
them.

## 48 - GitHub stamps its squash merges in local time, `+02:00`, not UTC (OPEN)

**Every squash merge GitHub writes on `main` carries a `+02:00` offset**, for its
author and its committer time alike. All 39 of GitHub's commits among `main`'s
last 200 read that way on 2026-09-28, while every commit the pipeline's runner
writes ends in `Z`. The instant is right and only its offset is wrong, but
CLAUDE.md section 2 says a commit time is UTC, and two such times compared as text
rather than as instants sort a merge and a pipeline commit in the wrong order.
The one program here that reads commit dates,
`services/gardener/src/find-corpus-history-boundary.ts`, decides by `%at`, which
carries no offset, so no decision reads it today; the boundary's author time it
reports keeps whatever offset that commit carries.

**The home is outside the repository, and it is not yet known where.** A commit
made on this machine takes `TZ=UTC` for the commit
([`docs/reference/agent-notes/git-and-github.md`](../docs/reference/agent-notes/git-and-github.md)),
and a merge GitHub writes takes no such switch. The likeliest source is the
time-zone setting of the account that merges - an estimate, not measured. One
merge settles it: set that zone to UTC, merge one pull request, and read
`git log -1 --format=%cI` on the merge. If the offset stays, the remaining choice
is between living with it and merging on this machine under `TZ=UTC`, which
changes how every row merges. Level 1 - a wrong offset is visible on the commit
that carries it, and nothing depends on it.

Execution maintainer: the repository maintainer for row 48; check both `%aI` and `%cI` on the next normal squash merge, and require UTC offsets or an explicit UTC-policy decision before closing the row.

Found on 2026-09-28 by plan 51's maintainer, while merging that plan's row 5.

## 43 - A section that follows the days control changes height and moves the page under the reader (OPEN)

**When the reader changes the span, a section that follows it can redraw at a
new height, and everything below it moves.** A reader looking at a panel further
down loses their place, for a reason they did not cause and cannot see. Jony
raised it in review of plan 51's rows. The console already holds this rule for
one surface: `frontend/src/lib/console/strip.ts` keeps the page still when the
tab strip sticks and gets shorter.

**The home is the console layout**, as one rule for every section that follows
the window, not a fix inside each panel. Level 2 - every windowed section on the
five routes, each checked by name.

Execution maintainer: this plan's row 43 worker; changing every preset at the documented widths in both themes must leave the windowed sections' settled positions unchanged.

Filed on 2026-09-28 from Jony's review.

## 41 - Span sentences print "in these 1 days" at the one-day window (OPEN)

**At the one-day preset, a panel's sentence reads "in these 1 days".** The
sentences put the window's number straight in front of a literal `days`. A text
search on 2026-09-28 finds 102 lines in 25 files under `frontend/src` that
splice a day count in front of `days`, so each is a candidate. Seen on the
console by plan 51's row 2, which changes no panel.

**The home is the console sentence helpers**: one rule for a count and its
noun, used by every sentence that names the span. Level 1 - wording, and a wrong
version is obvious on the page.

Execution maintainer: this plan's row 41 worker; browser checks of one-day and multi-day windows must show the correct singular and plural wording on every console route.

## 37 - Two colours of the dark chart ramp look the same, so two machines read as one (OPEN)

**The chart ramp is meant to tell eight series apart, and in the dark theme it
tells six.** Its third and sixth colours - stops 3 and 6 in
`frontend/src/styles/tokens.css`, `#4fc7dd` and `#3fc3e0` - are 2.3 apart on the
CIEDE2000 scale. That scale measures how different two colours look: about 2 is
the smallest difference most people can see with the colours touching, and about
10 reads as clearly different. Every other pair of the first seven dark stops is
9.3 or more apart, and the same pair in the light theme is 9.2 apart. Measured
2026-09-27.

**A reader meets it first on the Hardware route's machine-kinds chart.** The
colour ramp hands out its stops by sorting on each machine's key, which is
arbitrary on purpose, and AMD EPYC 7763 and AMD EPYC 9V74 landed on stops 3
and 6. Plan 51's row 1 moved the ramp's own `Other machines` group from second
place to last, and that put those two bars next to each other: over the 30-day
window both draw in 8 of the 11 day groups, and at a glance the second reads as
part of the first. The readout under the plot names every bar and the order is the same
on every day, so a reader who looks can tell them apart. A reader who glances
cannot, so the panel fails the two-second check on the dark theme, which is the
default. Any chart that draws both stops has the same fault, wherever they land.
Since 2026-09-30 the machine panels colour a machine by its speed, one hue in
steps, so they no longer draw these two stops; the fault stays with every other
chart that does.

**The fix is one colour, then every pair measured again.** Pick a new dark
`--chart-6` that is at least 10 from every other stop and from `--chart-change`,
is not green, amber or red, and reaches at least 3:1 on `--color-surface`
(`#141922`). Then measure every pair in both themes again: dark stops 1 and 5
(9.3) and light stops 3 and 6 (9.2) are also under 10. Level 2 - every chart that
draws stop 6 changes colour, so each one is checked by name, in both themes.
Susan rules the colour.

Found on 2026-09-27 by plan 51's row 1, in its browser check. Susan ruled it out
of that row: the fault is in the colours the whole site shares, so it takes its
own change and its own browser check, and it is the next thing to fix on that
chart.

## 31 - The council's selection artifact is named for one date and carries several (OPEN)

`.github/workflows/llm-council.yml:243` names the upload
`council-selection-${{ steps.decide.outputs.date }}`, and the collecting job
downloads it on `council-selection-*`. Since the night plan landed, that one
artifact carries **every** date the night covers, as directory levels inside it.

Nothing collides, because a run makes exactly one of them. So this costs nothing
until somebody reads the artifact list to find out what a night did, and the
name tells them one date when the contents hold three.

Found 2026-09-21 by the row that built the night plan, which left it rather than
churn a test it did not otherwise touch.

## 29 - A shard is called a `unit` in the council's workflow (OPEN)

The scrub that deleted `leg` on 2026-09-21 replaced it with `unit` in
`.github/workflows/llm-council.yml` and its Python tests. The tests are deleted
now; the word stays in the workflow, in about forty comments and in step names
such as `Run this unit of the tenant's work`.

**`unit` is a second name for `shard`, which is already the column, the knob and
the count.** `CLAUDE.md` section 0b says a borrowed second name is deleted
rather than replaced, so the scrub swapped one for another and is not done.

A rename of step names and comments, no behaviour. What makes it worth writing
down is that this is the **fifth** borrowed word this repository has had to
remove, and the first one removed by substituting a sixth.

## 26 - The settlement-key check reads one constant twice, so it cannot see a key lose a cell (OPEN)

`packages/ledger-file-writer/test/ledger-declarations.test.ts` checks that every
key cell is a declared column, that the judge and planner declarations match the
key tables they read, and the two keys it spells out (`gardener` and
`visual-prunes`). The planner check compares `PLANNER_ROW_KEYS` with itself.

What it cannot catch is the failure it exists for: a key that loses a cell. Drop
a column from any other key and the check stays green, and two rows that differ
only in the dropped cell start settling as one.

**Every keyed ledger but those two is exposed to this**, not just the one it was
found on. The fix is for one side to be derived from something other than the
constant - the committed header, or the contract's own field list.

Execution maintainer: this plan's row 26 worker; for each key cell, a bounded fixture pair differing only in that cell must stay separate, and dropping the cell must fail without deriving the expected answer from the key constant.

## 23 - The canary day records no settings, so nothing renders the rules (OPEN)

Four Hardware panels draw a dotted rule on every date a run recorded a changed
setting, with a readout naming what moved. No test renders one. The canary day
carries **22 run entries and not one has an `inputs` block**, so every panel that
reads the record draws its named absent state instead, and a browser check
asserting a rule would assert nothing.

What is covered is the pure module: `frontend/tests/settings-moved.spec.ts`
drives `frontend/src/lib/console/settings-moved.ts` from a six-day fixture that
carries states the committed archive has never produced. That holds the
arithmetic and the words. It cannot hold the page - whether the rule draws
behind the data marks rather than over them, whether the readout reaches the
reader, or whether a date with a rule and no reading draws both, which is the
state the panel exists for.

**The fix is a canary change, and the blast radius is why this is filed rather
than done.** `frontend/scripts/canary-day/declare-canary-runs.ts` writes those run records and
four other panels' specs read the tree it builds, so a widened record is a change
every browser spec on that route runs against. The smallest version gives one
canary date an `inputs` block and leaves the rest without one, because that
mixture is the state the committed archive is actually in.

Found on 2026-09-21 by the row that shipped the rules, which declined to widen
into it.

## 2 - The faithfulness thresholds have no labelled error rate (OPEN)

No current threshold has a measured human error rate. Re-cutting the bands is a
Level-5 reader-facing decision, so no threshold moves until the evidence exists
(Guardrail #10).

No label was ever recorded, and the labelling tool was deleted on 2026-12-27.
Measuring an error rate now needs a new instrument.

The canonical measurement contract lives in
[`docs/concepts/evaluation.md`](../docs/concepts/evaluation.md).

## See also

- [`docs/concepts/evaluation.md`](../docs/concepts/evaluation.md) - the label and calibration contract.
- [`docs/architecture/publishing/frontend.md`](../docs/architecture/publishing/frontend.md) - the console timing surface defect 15 repaired.
- [`CLAUDE.md`](../CLAUDE.md) - the validation receipt defect 20 pinned to the tree it is about.
- [`docs/reference/agent-notes/gates-and-builds.md`](../docs/reference/agent-notes/gates-and-builds.md) - what a stale-input failure says now that defect 20 is closed.
- [`docs/how-to/distill-a-plan.md`](../docs/how-to/distill-a-plan.md) - how closed rows leave this file.
