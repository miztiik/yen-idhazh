# Overlapping runs: publish what the day lacks, skip what another run holds, retry no failed article, clean up

**Last Updated**: 2026-12-09

**Level**: 3 - the publish gate, the planner's history reads and two config files; no persisted payload shape changes.

## 0. Operating contract

Table A - Scope and execution

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Scheduled runs of one UTC day overlap because GitHub starts them late and bunched, so a later run plans the articles an earlier run already selected, does the work, and the publish gate refuses its whole candidate; and the planner's same-day failure memory has returned no row in production since the TypeScript planner became primary, so failed articles are planned again. |
| A2 | Hard scope - in | - Row 1: the publish gate drops items the day's edition already holds and publishes the rest; every other refusal stays.<br>- Row 2: the planner's existing history read skips articles another run selected within a configured number of hours of that run's start.<br>- Row 3: the planner's same-day failure read works, and every failure code the planner can act on is final for the UTC day.<br>- Row 4: delete the code and prose this leaves unused or untrue, state each rule once, retire this plan.<br>- Each row updates the docs of what it changes. |
| A3 | Hard scope - out | See Table B. |
| A4 | Test policy | No new tests. Existing checks run unchanged. An existing test is edited or deleted only when this change makes it fail or removes what it tests, and the pull request names the reason. What the existing checks cannot show is stated in each row's Oracle and settled by the observation named there. |
| A5 | ESCALATE triggers | 1. A persisted shape must change: a ledger row, the run plan, the edition, the run manifest or a shared config contract.<br>2. The planner's projection refuses a row of a committed item-health day, which is a mismatch between the Python writer and the planner's reader; surface it and do not widen the projection.<br>3. Reading two UTC days through the existing planner day reader cannot return the rows of a real compacted day; name the failure and price another read, never scan the tree (Guardrail #12).<br>4. The gate change cannot leave every earlier item's `introduced_by_run` and the run manifest's numbers unchanged.<br>5. A new route, workflow step, ledger or lock looks necessary. |
| A6 | Chosen strategy | Fix both ends with the smallest owned change, then remove what the change leaves behind: the gate stops refusing what the merge already drops; the planner's existing history read learns one more thing to skip and is made to read the failures it already claims to read. Fowler ruled the design; scope decisions are labelled Delivery scope. |
| A7 | Execution | Autonomous orchestrator per [execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 1: every row names this file for its own Reckoner line, rows 3 and 4 edit files an earlier row edited, and row 2 follows row 1 so an overlap is harmless before it is made rare. |

Table B - What is out and what it costs

| Id | Out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | A lock or queue between runs (a workflow concurrency group) | Two runs whose planning phases overlap cannot see each other's selection and still plan the same articles; after rows 1 and 2 that costs duplicate work, never a refused run. A concurrency group also keeps one waiting run, so a queued slot is replaced by the next. | A measured rise in such overlaps (count scheduled run pairs whose starts are closer than a planning phase, from `gh run list`) or a runner-minute budget. The documented no-queue design is a dated decision to re-price, not a law. |
| B2 | A re-run attempt planning from a fresh checkout | A re-run attempt reuses the first attempt's commit, so it cannot see ledgers committed since and can plan articles another run has selected or published; after rows 1 and 2 that costs duplicate work only. | Re-run attempts that visibly repeat another run's articles; the change is a workflow checkout step. |
| B3 | Stopping the publish phase from filing published rows for items the merge dropped | The published ledger holds a repeated row for such an address under the same date; readers keep the earliest row, so no date moves. | A reader that counts rows instead of addresses, or a decision to rebuild the rows from the fresh base inside publish preparation (changes which bytes count as completed evidence; Level 4). |
| B4 | Publishing the finished articles of runs the gate refused before row 1 | Those articles wait out the timeout and are selected again, or assembly recovery publishes them from retained artifacts. | A request to run assembly recovery for named runs. |
| B5 | Aligning the planner's published lookback with the gate's published window | An address published before the planner's lookback but inside the gate's window can still be selected, worked and then refused whole by the gate's already-published-address check. | Refusals with that text after row 2, or a decision to turn that refusal into a recorded drop (E1). |
| B6 | Reading the previous UTC day's failure records | An article that failed late in one UTC day can be selected again early the next day. | Measured repeats across midnight (count `url_key` values that failed on day D and were selected again on day D+1), then name one more day in the settled-failure read. |
| B7 | The failure codes the planner contract excludes (`robots_denied`, `robots_unreachable`, `summary_too_short`) | An article that failed with one of them can be planned again the same day. The robots codes cannot arise from natively planned articles; a too-short summary is documented as not settling the article. | A change to the planner's failure vocabulary in `common-contracts` (version stamp, changelog, the pinned exclusion in `rejection.test.ts`); price it by counting `summary_too_short` rows per day. |
| B8 | Reporting how much exclusion history a run read | A broken read looks like an empty one: the settled-failure read returned nothing in production and no report said so. | A coverage line in the planning job summary or a history log record (a report contract change). |
| B9 | Changing how the planner hands its articles to the worker | None from this plan: the worker still reads one file bound to its run identity (id, date, attempt, commit, checksum), and any producer that writes it with that identity works. | A separate design for where article text lives and which file a run takes. |
| B10 | Merge attribution and vectors when fragments complete in a different order from their publication | Shared items are attributed to the run whose fragment completed first (`completed_at`), which can differ from the run that published first, and a dropped copy's vector replaces the kept item's; no item is lost or doubled. | A reader-visible mislabel; the fix changes merge ordering (Level 4). |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table C - Delivery

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Publish only what the day lacks | - | A | DONE | stunning-broccoli | - | App session c206315b-88fc-43b2-ae82-109af367f733 |
| C2 | 2 | Skip articles another run selected within the publish timeout | 1 | B | DONE | ubiquitous-dollop | - | App session 7b1e8d31-41ee-42b4-bd16-df5c8d2dff16 |
| C3 | 3 | Do not retry failed articles on the same UTC day | 2 | C | DONE | laughing-couscous | - | App session 70cde9e3-77d8-42d5-b5e3-6151633945fe |
| C4 | 4 | Remove what the change made obsolete and retire this plan | 3 | D | PENDING | - | - | - |

## 2. Publish only what the day lacks

### Row #1 - Publish only what the day lacks

- **Scope:** The publish gate drops items the base edition already holds and publishes the rest of the candidate instead of refusing the whole run; every other refusal stays.
- **Tasks (one commit each, in this order):**
  1. Gate cases. In `require_selected_candidate`, after the fragment checks and in this order:
     1. Base edition absent: a retained fragment refuses (unchanged); otherwise every fragment item remains.
     2. Base edition present, this run in it and its fragment retained: the retry rule (D4).
     3. This run in the edition without its retained fragment refuses, and a retained fragment whose run is not in the edition refuses, each with its own message; together they replace the single message "selected candidate overlaps an existing edition item or run".
     4. Neither: `remaining` is the fragment's items whose id is not an item id of the base edition (D1).
  2. Counts. The day ceiling counts the edition's items plus `remaining`. The already-published-address check reads and checks `remaining` only, and a candidate with no `remaining` returns before the published ledger is read (D2).
  3. Docstring. `_published_rows` states that a dropped item is filed again under the same date (D5).
  4. Docs. `committing.md`: the selected-input paragraph and one `## Design rationale` paragraph. `layout.md`: the "Membership only grows" bullet and the `_published_rows` paragraph. Refresh each page's `Last Updated`.
- **Files touched:**
  - `backend/utilities/digest_assemble.py`
  - `backend/idhazh/stages/assemble.py`
  - `docs/architecture/publishing/committing.md`
  - `docs/architecture/publishing/layout.md`
  - `TODO/20261209-overlapping-digest-runs-plan.md`
- **Acceptance gates:**
  - Local: `npm --prefix .\frontend run test:changed -- --list` (record the selected inputs); `.\.venv\Scripts\python.exe -m ruff check` on the two changed Python files; `.\.venv\Scripts\python.exe -m mypy`; `.\.venv\Scripts\python.exe -m pytest -n 0 backend/tests/workflows/test_publication_conflict.py backend/tests/workflows/test_digest_publication.py backend/tests/workflows/test_digest_recovery.py`. A module that needs Bun packages the local install cannot provide runs in CI instead. No browser smoke: no published-site code changes.
  - CI: the backend suite on the merge candidate, once.
  - Optional, never committed: where the local install allows, edit the conflict test's rival so it publishes the candidate's own item id, run it once, read the landed `digest.json`, discard the edit and put the result in the pull request description.
  - Named observation, on the next scheduled day on which two runs overlap: the later run's `assemble` log has no `integrity-refused`, and in that day's `digest.json` its `items_added` is below its `items_succeeded` in `run.json`. If the old overlap message appears, or a retried delivery refuses with "retained fragment differs from accepted edition membership", revert this row.
- **Oracle:** The existing conflict test's cases still pass: a same-day repeat under a different item id still refuses, a full day still refuses, an earlier-day repeat still refuses, and appending to an earlier run's day still lands. It passes on the base tree too, because it guards what the change could break. It cannot settle the drop or the retry containment: no existing case plants an item id the edition already holds, so only the observation (or the optional replay) does.

Table D - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| D1 | Overlap is resolved by dropping, as the documented design says: assembly keeps the first copy of an item and discards the later one (`layout.md`, "Membership only grows"; `prepare_day` keeps an item only when its id is not already held). Before the selected-input gate merged on 2026-12-08, overlapping runs published this way: run 48005153247 added fewer items than it succeeded on (`items_added` in that day's `digest.json` against `items_succeeded` in `run.json`). | Fowler / publish gate |
| D2 | Refusals that stay: producer binding; an immutable fragment present and byte-equal to its completed bytes; a fragment that accounts for its plan and holds only planned items; a base edition and manifest that are paired and dated alike; the two halves of the old compound refusal, stated separately (task 1.3); the day ceiling and the already-published-address check, both on `remaining`. A same-day repeat under a different item id is not dropped, so the address check still refuses it. | Fowler / publish gate |
| D3 | The drop belongs to the merge that already exists; the gate only stops refusing and counts what remains. Publish and assembly recovery share this one function, so both get the rule. | Fowler / publish gate |
| D4 | A retry (this run and its fragment both already held) is accepted by containment, not equality: every fragment item is in the edition at the same source address, and every item the edition attributes to this run is in the fragment. After a drop the edition attributes fewer items to the run than its fragment holds, so equality would refuse a correct retry. Anything else refuses "retained fragment differs from accepted edition membership". | Fowler / retry |
| D5 | `_published_rows` keeps its behaviour. The publish phase's checkout is the trigger commit and cannot see the earlier run's edition, so the join files a repeated row for a dropped item under the same date; readers keep the earliest row (`load_published`, and the planner's published read). The docstring and `layout.md` say so. | Fowler / ledger |
| D6 | The drop shows only in the run's published `items_added` against its `items_succeeded`. No new field, log record or counter. | Fowler / contracts |

Table E - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Also turn the "already published address" refusal into a recorded drop | A quiet skip needs its own count and log, and the planner's published read is meant to stop that case. | One count and one log line in the gate; price it by counting that refusal after row 2 lands. | Fowler / publish gate |
| E2 | Stop the extra published rows in this row | Cannot be done where the rows are written: the checkout cannot see the earlier run's edition. | Rebuild the rows from the fresh base inside publish preparation (Level 4, B3). | Fowler / ledger |
| E3 | Ignore the fragment on retry | Would accept a retry whose fragment differs from the edition it claims to have produced. | The retry guard stops detecting a changed fragment; price it with the optional replay and a fragment that differs. | Fowler / retry |
| E4 | Refuse a same-id item whose source address differs from the edition's | Cannot fire: item ids derive from the address, so the same id is the same address; an untestable branch. | About four lines; take it only if a second id scheme appears for natively planned items. | Fowler / publish gate |

## 3. Skip articles another run selected within the publish timeout

### Row #2 - Skip articles another run selected within the publish timeout

- **Scope:** The planner's history read also captures the articles other runs selected within the timeout, and the harvest and screening gates skip them before any page request.
- **Tasks (one commit each, in this order):**
  1. Contract and setting, no behaviour change:
     1. `rejection.schema.ts`: add the reason (F2) to `DropReasonSchema` and `REASON_STAGES` (stages `harvest-feeds` and `screen-article-candidates`), to `REQUIRED_DETAILS` with `matched_url_key`, and to the list of reasons that may lack a title. Set `CANDIDATE_REJECTION_VERSION` to the UTC date of the commit and add one one-line changelog entry; keep the four newest changes and the pointer.
     2. `service-settings.ts` and `config/feed-ingest-plan-service.json`: add the setting (F3, F4).
  2. Reader and wiring:
     1. New `read-selected-by-another-run.ts` (F5, F6).
     2. `read-run-history.ts`: call it inside the existing `Promise.all` with `context.now` and `context.run_id`, and attach its result to both captured-day exclusion entries.
     3. `harvest-types.ts` and `screening-input.ts`: declare the optional field (F2).
     4. `prepare-article.ts` and `triage-gates.ts`: reject with the reason and `matched_url_key` straight after the settled-failure check.
     5. `select-articles.ts`: pass the field into screening.
     6. Existing tests: change only those this breaks (F7).
  3. Docs. `planner-feed-history.md`: the "loads and validates" sentence, the "Selected articles are not publication evidence" passage and one `## Design rationale` paragraph (F9). `feed-plan-runner.md`: the setting beside `inputs.published_url_lookback_days` and the history list. `feed-planner-ledgers.md`: row L4 in Table L, in its four-column shape. `freshness.md`: the overlap paragraph. `github-actions.md`: the overlapping-runs sentence names both ends, linking `committing.md` and `planner-feed-history.md`. Refresh each page's `Last Updated`.
- **Files touched:**
  - `packages/common-contracts/src/schemas/rejection.schema.ts`
  - `services/feed-ingest-plan/src/config/service-settings.ts`
  - `config/feed-ingest-plan-service.json`
  - `services/feed-ingest-plan/src/read-ledger-history/read-selected-by-another-run.ts`
  - `services/feed-ingest-plan/src/read-ledger-history/read-run-history.ts`
  - `services/feed-ingest-plan/src/harvest-feeds/harvest-types.ts`
  - `services/feed-ingest-plan/src/harvest-feeds/prepare-article.ts`
  - `services/feed-ingest-plan/src/screen-article-candidates/screening-input.ts`
  - `services/feed-ingest-plan/src/screen-article-candidates/triage-gates.ts`
  - `services/feed-ingest-plan/src/select-articles.ts`
  - `docs/architecture/sources/planner-feed-history.md`
  - `docs/architecture/sources/feed-plan-runner.md`
  - `docs/architecture/sources/freshness.md`
  - `docs/reference/feed-planner-ledgers.md`
  - `docs/reference/github-actions.md`
  - `TODO/20261209-overlapping-digest-runs-plan.md`
  - any existing test this change breaks, added here in the same commit
- **Acceptance gates:**
  - Local, where `bun install --frozen-lockfile` works for both packages (otherwise CI is the gate): `npm --prefix .\frontend run test:changed -- --list` (record the selected inputs); `bun run --cwd .\packages\common-contracts check`; `bun run --cwd .\packages\common-contracts test .\test\rejection.test.ts`; `bun run --cwd .\services\feed-ingest-plan check`; the native planner selection in [run-the-gates.md](../docs/how-to/run-the-gates.md) (it includes `early-age`, `ledger-history`, `curate` and `plan-engine`).
  - CI: frozen Bun installs, both packages' suites, and the backend suite (Python bindings).
  - Named observation, on the first scheduled run that starts inside the timeout after another run's planning commit: its planning job summary's "Why articles were not selected" table (Table F) shows "selected by another run" with a count above zero, and the two runs' `selected-articles` files share no `url_key`. If they still share, or the run selects fewer articles than its limit, set the key to 0 (a config edit that takes effect on the next run) and open a defect.
- **Oracle:** The existing `rejection.test.ts` loop proves the new reason's stage and required-detail rules, because it iterates every reason; the existing planner suites prove nothing else moved. It passes at both ends by design. It cannot settle that any article is skipped, that the two UTC days are read correctly, or that the default fits: only the observation does.

Table F - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| F1 | The rule lives in the planner's existing history capture (`readRunHistory`), which is loaded once per run and shared by every planner route that reads the captured exclusions. No route, request or response contract changes, and no workflow step, ledger or lock is added. | Fowler / planner API |
| F2 | Names, declared once: reason `SELECTED_BY_ANOTHER_RUN`; exclusions field `selected_by_another_run`, a set of article address keys, optional wherever exclusions are declared so existing callers compile unchanged; reader `readSelectedByAnotherRun` in `read-selected-by-another-run.ts`; setting `inputs.selected_articles_publish_timeout_hours`. | Fowler / planner history |
| F3 | The setting lives in `config/feed-ingest-plan-service.json`, the file the workflow's planner loads, beside `published_url_lookback_days`: a number of hours from 0 to 12, where 0 turns the skip off. The cap keeps the read to two named UTC days (Guardrail #12). | Fowler / config |
| F4 | The default and committed value is 4. Sizing evidence, an estimate to re-derive from job times in `gh run view`: over the 34 successful runs of 2026-12-05 to 2026-12-09, planning start to publication took at most 109 minutes (selection to publication at most 86). Four hours covers that with margin and still frees the articles of a run that dies. | Delivery scope |
| F5 | The rule: an article is held when another run selected it and that run's planning start (`plan-runs.started_at`, a UTC instant) is not earlier than this run's `context.now` minus the setting. `selected-articles` rows join `plan-runs` rows on `(run_id, attempt)`. This run's own `run_id` is ignored, which covers its re-run attempts. A selected row with no `plan-runs` row cannot be dated and is not held. The article's outcome is not consulted: published and failed articles are skipped by their own rules, and an article with no outcome once the window has passed is selectable again. The window left after the selection is committed is shorter than the setting by the planning phase. | Fowler / planner history |
| F6 | Reading: the UTC day of `context.now` minus the setting and the UTC day of `context.now` (one read when they are the same day), for each of the two ledgers, each through the existing `readPlannerDay` with the day input `{ day }` and its own history cache, over the registrations `selected_articles` and `plan_runs` that `loadPlanInputs` already declares. A missing day and a refused or unreadable file are gaps the existing planner day reader reports and logs; they hold nothing and do not fail planning, and any other error fails planning like the other planner history reads. A setting of 0 reads nothing. The reader takes only SHA-256 keys and run ids from the planner's own ledgers and uses them as set members, never as paths, URLs or shell arguments (Guardrail #11); its input is two named days of two ledgers, bounded by the runs per day. | Fowler / planner history |
| F7 | A planner test that runs two executions against one root with fixed clocks can now skip the first run's articles. Fix such a test by setting the setting to 0 in its settings (the documented off position) or by starting the later run after the window; add no test. | Fowler / tests |
| F8 | The reason is a skip, not a failure: it has no feed attribution (the same path as `ALREADY_PUBLISHED`), so no feed's reliability changes. It appears in the existing grouped counts (feed health `rejection_counts`, job summary Table F) under the label the report derives from the reason word; no new ledger column and no `plan-runs` metric. | Fowler / planner health |
| F9 | `planner-feed-history.md` says selected articles are not publication evidence. That stays true: a selected article never counts as published. The page gains the time-limited exception and a `## Design rationale` paragraph saying why selection is time-limited and why the clock is the run's start. | Fowler / docs |

Table G - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | Skip until the end of the UTC day, with no setting | A run that dies after planning hides its articles from every later run for up to a day, and midnight forgets everything while runs are still working. Runs 48208508174 and 48231830338 on 2026-12-09 finished their work and were refused at publish, so the articles only they selected went unpublished. | None in code; price it by counting selected articles never published per day. | Fowler / planner history |
| G2 | Count selected articles as published | Published means a reader has the article; a run that dies would hide its articles for the whole published lookback. | A planner writer for the published ledger and a way to retract it. | Fowler / ledger |
| G3 | Read the digest run-plan ledger instead of `selected-articles` | It is Python-owned and committed by the later `plan` job, so the planner would read another language's shape. | A TypeScript projection contract over that ledger and a parity test. | Fowler / planner history |
| G4 | Put the setting in `config/feed-ingest-plan.json` or `config/idhazh.json` | The first is a shared contract that needs a version stamp and changelog; the second is Python-owned and reaches the planner only through a copy. | A contract bump, or a Python knob plus a TypeScript copy plus a binding test. | Fowler / config |
| G5 | A new planner route or a separate delta API for the hold | The captured history is already loaded once per run and shared by every route that reads exclusions; a new route adds a contract and a call for no new input. | A new path in `PLANNER_API_PATHS`, a route, a client call and its tests. | Fowler / planner API |

## 4. Do not retry failed articles on the same UTC day

### Row #3 - Do not retry failed articles on the same UTC day

- **Scope:** The planner's same-day failure read returns the day's failed articles, and every failure code the planner can act on is final for the UTC day, so a later run of that day does not plan an article that failed with one of them.
- **Tasks (one commit each, in this order):**
  1. Read fix. `read-exclusion-evidence.ts`: `namedDays` returns the default input with the raw day directory for both ledgers, and the settled-failure read passes `rawDirectory` to `readLedgerDay` exactly as the published read does (H3); delete the now-unused `rawIndex` parameter of `defaultInput`.
  2. Config. `config/idhazh.json` `collect.settled_failure_codes`: every item-health failure code except the three the planner contract excludes (H2), in the order of `FailureCode` in `backend/idhazh/contracts/item_health.py`. `knobs/collect.py`: rewrite the field's description (H6); its default is unchanged.
  3. Docs. `freshness.md`: rewrite "A failure that cannot change today is remembered too" (the list, the commit time, the excluded codes) and add one `## Design rationale` paragraph. `run-limits.md`: the `collect.settled_failure_codes` bullet. `item-health.md`: the writer sentence near the top and the usage rule beside `FailureCode`. `planner-feed-history.md`: the sentence about codes the planner ignores, naming all three; `feed-harvesting.md` links to it instead of repeating it. Refresh each page's `Last Updated`.
- **Files touched:**
  - `services/feed-ingest-plan/src/read-ledger-history/read-exclusion-evidence.ts`
  - `config/idhazh.json`
  - `backend/idhazh/contracts/knobs/collect.py`
  - `docs/architecture/sources/freshness.md`
  - `docs/concepts/config/run-limits.md`
  - `docs/architecture/sources/item-health.md`
  - `docs/architecture/sources/planner-feed-history.md`
  - `docs/architecture/sources/feed-harvesting.md`
  - `TODO/20261209-overlapping-digest-runs-plan.md`
- **Acceptance gates:**
  - Local: `npm --prefix .\frontend run test:changed -- --list` (record the selected inputs); `.\.venv\Scripts\python.exe -m ruff check` and `-m mypy` on `knobs/collect.py`; `.\.venv\Scripts\python.exe -m pytest -n 0 backend/tests/contracts/test_app_config.py` (it validates the committed `config/idhazh.json`); where `bun install --frozen-lockfile` works, `bun run --cwd .\services\feed-ingest-plan check` and `bun run --cwd .\services\feed-ingest-plan test .\test\early-age.test.ts .\test\raw-day-members.test.ts .\test\ledger-history.test.ts .\test\history-window.test.ts .\test\triage.test.ts` (otherwise CI is the gate).
  - CI: the backend suite and the planner suite on the merge candidate, once.
  - Evidence, not committed, re-run at dispatch and again before merge: (1) list any `state/raw/item-health/<YYYY>/<MM>/<DD>/` folder and confirm it holds no `index.json`; (2) with pyarrow over every file of one real day, confirm the columns `ItemHealthFailureProjectionContract` projects have the declared type and nullability, the row version equals `ITEM_HEALTH_ROW_SCHEMA_VERSION`, and `ItemHealthFailureProjectionSchema` would accept every row. A refused row is ESCALATE trigger 2.
  - Named observation, on the first planning job after the merge and on the first later run of a UTC day whose earlier run committed a failed article: the planning job completes without a history read error, its job summary's Table F shows "settled failure" with a count above zero, and that day's item-health rows hold no `url_key` with a failed outcome in one run and any row from a later run. If planning fails on the read, revert task 1 (reverting only the config leaves the new read in place); if a code retried that should not have been, read its `code` and add it to the list.
- **Oracle:** The existing settled-failure tests, which author their raw files explicitly, still pass; they prove the code filter, the eligibility filter and the day match. They cannot settle the default input, which is the very path that was broken: only the evidence and the observation settle it.

Table H - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| H1 | Every failure code the planner can act on is final for the UTC day, including codes that describe capacity or infrastructure rather than the article (`not_attempted`, `shard_out_of_time`, `model_unreachable`, `model_timed_out`, `network_error`, `http_server_error`, `http_rate_limited`, `unknown`): an article that failed in any run is not planned again by a later run of that day. Cost, an estimate to re-derive from one day's item-health rows grouped by `url_key` and ordered by run id: on 2026-12-09 (measured at 23:20 UTC, before the day ended) 9 distinct articles failed, all `bad_shape`, and 4 of them succeeded in a later run. | Delivery scope |
| H2 | The list is every item-health failure code except the three the planner contract excludes (B7), in `FailureCode` order. It is the one place the policy lives: removing a code from it makes later runs retry that code, with a config edit and no code change. | Fowler / config |
| H3 | Root cause: the planner's default input for the same-day failure read names `state/raw/item-health/<day>/index.json`, which no raw day folder holds, and the reader answers "missing" with no rows when a named raw index is absent (`read-period.ts`). The planner's tests passed because they author explicit raw files. Production agrees: summed by `reason_code`, the `rejection_counts` of the `feed-health-state` files of 2026-12-08 and 2026-12-09 hold many `ALREADY_PUBLISHED` and no `SETTLED_FAILURE` (re-derive over those days' files). The fix reads the raw day directory, exactly as the published read already does. | Fowler / planner history |
| H4 | The scope stays the UTC day of the run (the day folder of `now`); tomorrow asks again (B6). | Fowler / planner history |
| H5 | Risk: this is the first production read of item-health by the planner, and a refused file raises and fails the planning phase, as a refused published file does. Rollback is the revert of task 1; the evidence gate exists to find a refusal before the merge. | Fowler / release |
| H6 | The Python field's default is unchanged and its description is rewritten; the committed config is the policy, because the planner reads `config/idhazh.json` directly. | Fowler / config |

Table I - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Keep capacity and infrastructure codes retryable | Reopens the retry path the policy closes. | Remove those codes from the list, one config edit; price it with the H1 measurement against repeated work that fails again. | Delivery scope |
| I2 | Treat any failed row as final regardless of the list | Leaves the list dead for the planner and a stale knob in the config contract. | A code change in `read-exclusion-evidence.ts` and removing the knob from the config contract (Level 4). | Fowler / config |
| I3 | Catch a read error in the settled-failure read and plan without the failure memory | The published read treats the same errors as fatal, and a swallowed fault hides a broken read - the failure this row fixes. | About ten lines and a history log record in `read-exclusion-evidence.ts`; take it if the first planning job after the merge fails on the read. | Fowler / planner history |

## 5. Remove what the change made obsolete and retire this plan

### Row #4 - Remove what the change made obsolete and retire this plan

- **Scope:** Delete the code and prose this change leaves unused or untrue, state each rule once on the page that owns it, and delete this plan-doc.
- **Tasks (one commit each, in this order):**
  1. Dead Python reader. Delete `ledger.load_settled_failures` from `rows.py`, its import and `__all__` entry in `ledger/__init__.py`, and the imports ruff then reports unused; rewrite the `rows.py` module docstring's reader count and names; in `growing-reads.md` rewrite the sentence that names it and delete its table row. Before deleting, search the whole tree for the name: no caller and no test outside `TODO/` plan-docs, which are other plans' history and stay as written.
  2. Dead planner history code. Delete `named-days.ts`: `readNamedDays`, `usableDay`, `latestNativeRows` and `historyCoverage` have no reference anywhere, and `defaultDayInput` returns only `{ day }` for every caller because all pass planner-family prefixes and `loadPlanInputs` enforces that; replace its four calls (three in `src/read-ledger-history/`, one in `history-window.test.ts`, whose spread becomes `{ day, raw_files: [] }`) with `{ day }`. In `scripts/feed-ingest-plan-outputs.ts` delete `createHistoryDayInputs`, `completeHistoryDayInputs`, `resolveHistoryIndexes`, `historyIndexPaths` and `resolveHistoryInventory` (their only reader is one test) and the imports only they used. In `feed-ingest-plan-workflow.test.ts` delete the import and the statements of the test "bounded discovery history preserves covered-day membership and planner raw overlap" that call them, keep its `resolveHealthDays` half unchanged and retitle the test to what remains (J2).
  3. Stale claims. Re-run the searches in J3 over `docs/`, `backend/idhazh/`, `services/`, `config/` and `.github/`; rewrite or delete each hit that still states the old behaviour. Known at authoring: the commit-time claims in `persistence.md` and `pipeline-loop.md`, and the comments in `ledger/keys.py` (two) and `stages/common.py` (one) (J5).
  4. One statement per rule. Each rule lives on its owning page and the others link (J4): the overlap drop on `committing.md`, the selection hold on `planner-feed-history.md`, the failure memory on `freshness.md`. Confirm each of those pages holds its one `## Design rationale` paragraph and that none names a person, an approval or a ticket.
  5. Close. Confirm Table C is fully resolved, trace every defect a worker reported to a fix or a row, delete this plan-doc, and sweep the worktrees this plan created per [execute-a-plan.md](../docs/how-to/execute-a-plan.md#closure).
- **Files touched:**
  - `backend/idhazh/ledger/rows.py`
  - `backend/idhazh/ledger/__init__.py`
  - `backend/idhazh/ledger/keys.py`
  - `backend/idhazh/stages/common.py`
  - `docs/concepts/growing-reads.md`
  - `docs/architecture/contracts/persistence.md`
  - `docs/concepts/pipeline-loop.md`
  - `services/feed-ingest-plan/src/read-ledger-history/named-days.ts`
  - `services/feed-ingest-plan/src/read-ledger-history/read-discovered-evidence.ts`
  - `services/feed-ingest-plan/src/read-ledger-history/read-request-history.ts`
  - `services/feed-ingest-plan/src/read-ledger-history/read-run-history.ts`
  - `services/feed-ingest-plan/scripts/feed-ingest-plan-outputs.ts`
  - `services/feed-ingest-plan/test/feed-ingest-plan-workflow.test.ts`
  - `services/feed-ingest-plan/test/history-window.test.ts`
  - every other page the J3 searches change, added here in the same commit
  - `TODO/20261209-overlapping-digest-runs-plan.md` (deleted)
- **Acceptance gates:**
  - Local: `npm --prefix .\frontend run test:changed -- --list` (record the selected inputs); `.\.venv\Scripts\python.exe -m ruff check` and `-m mypy`; `.\.venv\Scripts\python.exe -m pytest -n 0 backend/tests/test_ledger.py backend/tests/contracts/test_ledger_package.py`; where `bun install --frozen-lockfile` works, `bun run --cwd .\services\feed-ingest-plan check` and `bun run --cwd .\services\feed-ingest-plan test .\test\feed-ingest-plan-workflow.test.ts .\test\history-window.test.ts .\test\ledger-history.test.ts` (otherwise CI is the gate). No browser smoke: no published-site code changes.
  - CI: the backend suite and the planner suite on the merge candidate, once.
- **Oracle:** A whole-tree search for each deleted name (`load_settled_failures`, `readNamedDays`, `usableDay`, `latestNativeRows`, `historyCoverage`, `defaultDayInput`, `createHistoryDayInputs`, `completeHistoryDayInputs`, `resolveHistoryIndexes`, `historyIndexPaths`, `resolveHistoryInventory`) finds nothing outside `TODO/` plan-docs that are other plans' history, and the checks above pass on the merge candidate. It cannot settle whether a page outside the J3 patterns still describes the old behaviour (K4).

Table J - Decisions

| Id | Decision | Authority |
| --- | --- | --- |
| J1 | A symbol is removed when a whole-tree search finds no reference outside its own file and tests, repeated at dispatch. Anything that needs a persisted-contract or config decision goes to Table K instead. | Fowler / deletion |
| J2 | Deleting the test of deleted code is allowed. Reason: the code has no production caller. Surviving guarantee: none needed, because no behaviour depended on it. The surviving half of a mixed test stays unchanged. | Fowler / tests |
| J3 | The stale-claim searches, a fixed list: `overlaps an existing`, `overlapping item or run`, `not a shared queue`, `Nothing queues`; `the moment an item settles`, `as each one settles`, `as soon as it settles`, `as the item settles`; `will not change before tomorrow`, `therefore retried`; `Selected articles are not publication evidence`, `selected-metadata linkage`; `robots_denied` beside `robots_unreachable` without `summary_too_short`; `already dropped every published address`; `_published_rows`; `load_settled_failures`. A hit that is still true, is history, or has an unrelated meaning is left. | Fowler / docs |
| J4 | A rule is stated once, on the page that owns it, and other pages link: the gate on `committing.md`, the selection hold on `planner-feed-history.md`, the failure memory on `freshness.md`. Rationale lives only in a `## Design rationale` section of the owning page, never in this plan. | Fowler / docs |
| J5 | Item-health rows are filed by the shard's `record` stage when the shard finishes and committed once by the shard's commit step, so every claim of an earlier time is corrected or reworded to state no time. | Fowler / docs |

Table K - Rejected alternatives

| Id | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Retire the remaining retired-planner leftovers in this row: the unused `seen` writer and reader (`append_seen`, `load_seen`), `collect.seen_window_days` and the `seen` ledger family, and `ledger.load_source_counts` with `collect.max_source_share_per_day` | Each changes a persisted ledger family or a config knob (Level 5) and needs its own decision. | A plan of its own: callers (none outside tests and one staging-registry entry found by search), registry and gardener entries, committed `state/` families, two knobs, their tests and doc rows; price it by listing each at that plan's dispatch. | Fowler / contracts |
| K2 | Retire the raw day index contract and its readers (`RawDayIndex` in Python with its tests and fixtures; the planner's `raw_index` input, reader branch and schema) | A search finds no writer of `index.json` in any raw day folder, but removing it deletes a persisted contract (Level 5). | A contract decision, a version stamp, Python and TypeScript test edits and fixtures; price it by listing the writers of `index.json` at that plan's dispatch. | Fowler / contracts |
| K3 | Keep this plan-doc as a record after closure | Git history is the record; a retained plan becomes a second copy that drifts. | None in code. | Fowler / docs |
| K4 | Rewrite every page that mentions the retired planner's vocabulary in this row | An unbounded sweep; this row sweeps the topics it changed, by the fixed list in J3. | A documentation plan with its own search list; price it by counting hits for the retired planner's vocabulary. | Fowler / docs |
