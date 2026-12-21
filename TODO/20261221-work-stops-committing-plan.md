# Work writes nothing to main; Assembly delivers its evidence

**Last Updated**: 2026-12-21
**Level**: 5 for Rows #2 and #5b (persisted shapes), 4 for Row #6 (the switch), 3 for Rows #3, #4 and #5, 2 for Rows #1 and #7.

## 0. Operating contract

Table A - Operating contract

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | A scheduled Work shard commits its own evidence to `main`, so it holds a write token and contends with every other writer for one branch. Work should seal what it produced and leave delivery to Assembly, so the Digest stages meet only through sealed hand-offs. |
| A2 | Hard scope - in | The scheduled Content refresh Work job and the evidence it produces: a sealed receipts manifest; Assembly admission and landing for the current run; the console band reading sealed evidence; recovery admission in both modes; removal of Work's Git delivery and write token; deletion of the Work delivery module. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | (1) Any file path, directory, permission or writer identity taken from artifact text instead of recomputed from `config/ledgers.json` and the authenticated run. (2) A persisted shape beyond or different from the two declared here (Tables F and L), including any new field in the publisher's terminal result. (3) Any change that makes publication depend on evidence landing successfully, or wait on it longer than its `work` deadline. (4) While both paths run (Rows #3 to #5), any `integrity-refused` landing, or a file Work delivered whose path or bytes differ from what its manifest entry derives. (5) After Row #6, a Work job that needs credentials. (6) A new budget or limit key. (7) Row #5b refuses evidence indexes written before it merges (L2); a maintainer accepts that cost before the row starts. |
| A5 | Chosen strategy | Fowler: two commits per run. Assembly lands the sealed Work evidence first as one add-only batch, then snapshots and publishes its own files. Publication waits on the first commit for at most its `work` deadline and never depends on its success. Work writes nothing to `main`. |
| A6 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 1: the rows share the workflow files, publisher intake and living docs, and each later row needs the earlier one on `main`. Fetch current `origin/main` for each new, named worktree and verify the row's predicates on that base. A row is done only once its CI-green PR is merged and its change is on remote `main`. Update only that row in Table C. |

Table B - Out of scope

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | The scheduled Plan job's own Git delivery (`services/feed-ingest-plan/scripts/record-planner-delivery.ts`) | Planner commits still reach `main` while a candidate is built, so Plan stays coupled to `main` in the scheduled path. | A count of planner-subject commits in a recent window (`git log --format=%s`) shows they restart candidates; then the same sealed hand-off applies to Plan, in its own plan. |
| B2 | Warming the story-vector cache before the snapshot, and reusing a prepared publish when none of its inputs changed | The first candidate stays expensive and any commit on `main` during it still restarts it. This plan removes one class of commit, not the cost of a restart. | The observation in Row #6 shows candidates still lost to commits on `main`. The warm-up reopens no ruling; reuse reopens the exact-base rule and is Level 5. |
| B3 | Fewer files per run (one file per ledger per shard instead of one per row) | The number of files landed per run is unchanged; this plan only moves them from per-shard commits to one landing commit. | A measured need to cut repository growth or landing time. It changes ledger writers and the one-timing-row-per-file rule in Work, so it is Level 5. |
| B4 | The publisher's own performance commits (`services/digest-publisher/src/append-publisher-performance.ts`) | A few Assembly commits per run remain. | Row #6's observation names them the main remaining commit source. |
| B5 | Bounds on model time: an in-process shard deadline, aborting a shard after consecutive timeouts, and a tokens-per-call alarm | A repeat of the thinking-on slowdown would again hold most concurrent job slots for hours and publication would again start late. | The next run whose model time exceeds its normal range; a separate plan owned by the model advisor. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 1 row in flight because the rows share the workflow files, publisher intake and living docs; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table C - Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Move the shared delivery helpers out of the Work delivery module | - | A | DONE | jubilant-carnival | - | - |
| 2 | Work seals a receipts manifest | - | A | DONE | jubilant-carnival | - | - |
| 3 | Assembly lands the current run's Work evidence | 1, 2 | B | DONE | jubilant-carnival | - | - |
| 4 | The console band reads sealed Work evidence | 3 | C | DONE | jubilant-carnival | - | - |
| 5 | Retained recovery admits Work receipts | 3 | C | DONE | jubilant-carnival | - | - |
| 5b | Handoff recovery admits Work receipts | 5 | C | DONE | jubilant-carnival | - | - |
| 6 | Work stops delivering | 3, 5 | D | DONE | jubilant-carnival | - | - |
| 7 | Delete the Work delivery module | 6 | E | DONE | jubilant-carnival | - | - |

## 2. Prepare

### Row #1 - Move the shared delivery helpers out of the Work delivery module

- **Scope:** Move the pure receipt validators, the private staging writer, the publication-state upsert and the receipt types into modules of their own, changing no behavior, so later rows never import a module scheduled for deletion.
- **Files touched:**
  - `services/digest-publisher/src/deliver-work-receipts.ts`, `services/digest-publisher/src/verify-work-receipts.ts` (new), `services/digest-publisher/src/upsert-publication-state-entries.ts` (new).
  - `services/digest-publisher/src/prepare-digest-delivery.ts` (imports the upsert from the Work delivery module), `services/digest-worker/scripts/read-work-receipts.ts` (imports the receipt types from it).
  - `services/digest-publisher/test/deliver-work-receipts.test.ts` (import paths only).
- **Acceptance gates:** Local, per the [gate guide](../docs/how-to/run-the-gates.md): inspect the shared changed-test selection, type-check `services/digest-publisher` and `services/digest-worker`, and run `deliver-work-receipts.test.ts` and `bun test --cwd services/digest-publisher ./test-owned/publisher-race.oracle.ts` with no change to their assertions. CI: the selected native suites green on the merge candidate. A search for `upsertPublicationStateEntries` finds one definition.
- **Oracle:** The existing two-worker race case passes unchanged. It cannot settle that the moved helpers fit Assembly's use; Row #3's cases do.

Table D - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| D1 | Move only what Assembly will reuse: `validateScopes`, `validateReceipts`, `stageOutput`, `upsertPublicationStateEntries`, and the `WorkDeliveryReceipt` and `WorkWriteScope` types. The disk source reader and the delivery loop stay in the delivery module, which only Work's delivery uses and Row #7 deletes. | Fowler |

Table E - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Export the helpers from the delivery module and import them from there in Row #3 | Assembly would depend on a module scheduled for deletion, and Row #7 would have to move them under a larger change. | Row #7 becomes a move plus a deletion with Assembly's tests in the same diff. | Fowler |

### Row #2 - Work seals a receipts manifest

- **Scope:** After Record, each Work shard stages one manifest and the files it names, flat in one directory, and uploads only that as its `work-receipts-N` archive; Work still delivers, and one shared derivation yields every path, member name, scope and writer from a manifest entry.
- **Files touched:**
  - `packages/common-contracts/src/schemas/work-receipts-manifest.schema.ts` (new), `packages/common-contracts/package.json` (export entry).
  - `services/digest-publisher/src/derive-work-receipt-scopes.ts` (new; it lives in the Publisher package because the Assemble job installs that package's dependencies and not the worker's, and Work already imports from the Publisher package).
  - `services/digest-worker/src/record-digest-trace.ts` (`digestTracePaths` and its ledger constant move into the derivation), `services/digest-worker/src/record-digest-visual-attempt.ts` (`digestVisualAttemptWriter` moves into it).
  - `packages/common-contracts/src/schemas/primitives.ts` (the version 8 file-id rule beside the unit-id rule), `services/digest-publisher/src/read-retained-archive.ts` (the member-name rule, exported so a test can use it).
  - `services/digest-worker/src/stage-work-receipts-archive.ts` (new), `services/digest-worker/scripts/record-work-shard-evidence.ts` (new; the body of `record`, extracted so it can be called and tested).
  - `services/digest-worker/src/prepare-digest-record-delivery.ts`, `services/digest-worker/scripts/run-private-digest-shard.ts` (importers of the moved helpers).
  - `services/digest-worker/scripts/read-work-receipts.ts` (builds receipts through the shared derivation), `services/digest-worker/scripts/run-digest-work-job.ts` (calls the extracted function).
  - `.github/workflows/digest.yml`, `.github/workflows/digest-work.yml` (the receipts upload names only the staging directory).
  - `services/digest-worker/test/digest-shard.test.ts`, `services/digest-worker/test/record-work-shard-evidence.test.ts` (new), `services/digest-publisher/test/derive-work-receipt-scopes.test.ts` (new), `packages/common-contracts/test/work-receipts-manifest.schema.test.ts` (new).
  - `docs/architecture/contracts/schemas.md`, `docs/reference/github-actions.md`.
- **Acceptance gates:** Local: type-check `packages/common-contracts`, `services/digest-publisher` and `services/digest-worker`; run the changed-test selection. Extend the real-shard case in `digest-shard.test.ts`, which already calls `readWorkDeliveryEvidence`: stage the archive, parse the manifest with the new contract, and for every receipt assert exactly one entry whose derived source path, target path, scope and writer equal the receipt's and whose SHA-256 equals the bytes at its derived member, and that every staged member name passes the archive reader's own member-name rule. Add one pure case per scope kind in `derive-work-receipt-scopes.test.ts`, a refusal case in `work-receipts-manifest.schema.test.ts`, and a case in `record-work-shard-evidence.test.ts` showing that a shard with no verified files stages nothing and returns its Record failure. Use in-memory inputs and no new fixture file. The contract carries a date-stamped version, a one-line changelog entry and the `current_only` read rule. CI: the selected native suites green. Observation, not a gate: the next scheduled run's `work-receipts-N` archive holds the manifest member (list the run's artifacts; do not dispatch).
- **Oracle:** Every receipt Work would deliver has exactly one manifest entry, deriving from that entry reproduces the receipt's paths, scope and writer, and every staged member name passes the archive reader's member-name rule. It cannot settle that Assembly accepts the archive; Row #3's cases read the real archive.

Table F - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| F1 | One manifest per Work shard, `work-receipts-manifest.json`, at the root of that shard's `work-receipts-N` archive. It holds the accounting day, the shard's job identity (run, attempt, commit, shard) and one entry per file: the scope name, the file id (the ledger file's UUID; none for the trace file, whose path derives from the writer) and the SHA-256. It has no path field, no permission and no instruction. Declared once in `packages/common-contracts` as a native contract. | Fowler |
| F2 | One derivation, `(ledger catalog, day, shard identity, scope, file id) -> source path in Work's scratch, archive member name, target path, permitted scope, writer`, builds the receipts Work delivers today and lets Row #3 recompute them, so producer and consumer cannot disagree. A ledger file's path is its ledger's day directory plus `<file id>.parquet`, the form `read-private-raw-day.ts` reports for every raw ledger including host fingerprints; the trace's path derives from the writer alone. File ids are checked with `FileIdSchema`, the version 8 rule beside the unit-id rule in `primitives.ts`. The member name is the file id plus its extension for a ledger file and a fixed name for the trace, so no member name contains a separator. | Fowler |
| F3 | The manifest is built from the same receipts Work's delivery receives, in the same `record` step and before any delivery decision, so a cancelled or non-delivering job still seals what it has. With no receipts nothing is written. | Fowler |
| F4 | The archive keeps its name `work-receipts-N` and retention, so no artifact name or limit key is added, but its layout changes: Work stages the manifest and the files it names flat in `backend/var/digest-work/sealed-receipts/` and uploads only that directory, because the archive reader refuses any member name with a separator and streams and counts every member. No reader of the old nested layout exists. The cost: private files that were never receipts are no longer retained in this archive. | Fowler |

Table G - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | No manifest: Assembly re-derives receipts from the files alone | `readWorkDeliveryEvidence` takes Record's completed-file list as an input, so re-deriving needs Assembly to read and verify every ledger file envelope itself, which widens parsing on the trust boundary. | Make Record's verification run from artifact bytes and move every scope derivation into Assembly; it saves one persisted shape and the version change in Row #5. | Fowler |
| G2 | Put the manifest in `items-N` or `evidence-N` | `items-N` admits only planned member names and is the Work output hand-off; `evidence-N` serves manual review with a different retention. | Loosen the `items-N` member rule, or tie recovery to review retention. | Fowler |
| G3 | Carry the paths in the manifest and validate them | A path field is artifact text to police; with none, escalation trigger (1) cannot occur. | One validation per path rule (traversal, day, scope directory) and a test for each. | Fowler |
| G4 | Keep the nested `work-receipts-N` layout and read only the named members | The reader refuses member names with a separator and counts every member against the intake limits whether or not it is kept. | Relax the member-name rule on the trust boundary and count only retained members; the gain is keeping unrelated private files in the archive. | Fowler |

## 3. Deliver at Assembly

### Row #3 - Assembly lands the current run's Work evidence

- **Scope:** In the scheduled run, Assembly admits each shard's receipts archive against the authenticated run, lands the admitted files as an add-only batch before it builds its candidate, and adds inventory entries for the files that landed; Work still delivers, so the two paths must agree.
- **Files touched:**
  - `packages/data-delivery/src/index.ts` (export the completed-batch landing function and its result type).
  - `services/digest-publisher/src/admit-work-receipts.ts` (new), `services/digest-publisher/src/land-work-evidence.ts` (new), `services/digest-publisher/src/land-current-work-evidence.ts` (new), `services/digest-publisher/src/collect-current-work-receipts.ts` (new), `services/digest-publisher/src/report-work-evidence-outcome.ts` (new).
  - `services/digest-publisher/src/derive-work-receipt-scopes.ts` (`workShardWriter`, so Work and Assembly derive one shard identity), `services/digest-publisher/src/verify-work-receipts.ts` (`checkWorkScopes`), `services/digest-worker/scripts/read-workflow-digest-shard.ts` (uses `workShardWriter`).
  - `services/digest-publisher/src/download-current-worker-archives.ts`, `services/digest-publisher/src/admit-current-publisher-source.ts`.
  - `services/digest-publisher/src/execute-publisher-command.ts`, `services/digest-publisher/src/prepare-publisher-candidate.ts` (the landed set reaches `prepareDigestDelivery`), `services/digest-publisher/src/prepare-digest-delivery.ts`.
  - `services/digest-publisher/src/decode-publisher-diagnostic.ts` (two registered warning codes for the outcome).
  - `.github/workflows/digest.yml` (the publish step gets an `id`; a later step fails the job from its output).
  - `services/digest-publisher/test/admit-work-receipts.test.ts` (new), `services/digest-publisher/test/land-work-evidence.test.ts` (new), `services/digest-publisher/test/sealed-work-receipts.ts` (new shared builder), `services/digest-publisher/test/publisher-contracts.test.ts`, `services/digest-publisher/test/stage-digest-candidate.test.ts`.
  - `docs/architecture/publishing/committing.md` (the order of the two commits, its Design rationale, the completed-output section, which names only Python callers today, and the Work deadline sentence), `docs/architecture/publishing/publication-inventory.md` (the publisher also records state entries for landed Work files), `docs/reference/github-actions.md` (the Assemble job).
- **Acceptance gates:** Local: type-check `services/digest-publisher`, `packages/data-delivery` and `services/digest-worker`; run the changed-test selection. `admit-work-receipts.test.ts` builds archives in memory from the real manifest contract and checks: (a) a shard is admitted at the derived target paths; (b) one altered byte, one unnamed member, another shard's writer, another day and one unregistered scope each refuse that shard while its sibling is admitted. `land-work-evidence.test.ts` uses a real bare origin: (c) with Work delivery absent, every admitted shard lands as one commit with the Work run's commit as `source_tip`, each file is on `main` at its derived path with its bytes; (d) a second call finds it already on main and adds no commit; (e) a path already holding different bytes on `main` refuses only its own shard and the sibling lands on the second call; (f) an unreachable origin returns not-landed without throwing, so publication proceeds; (g) no archives is none and unfetchable archives are not-landed. `stage-digest-candidate.test.ts` checks (h) landed files gain `state` entries in `publication.json`. Assert named paths; walk no directory. CI: selected native suites and the race oracle (unchanged; `executeAdmittedPublisher` keeps its signature). Not tested: the router's call (it adds no branch beyond the tested functions) and the workflow's failing step. Observation, not a gate: on the next scheduled runs read the Assemble log's landing status and refused shard list; where Work already delivered a file the landing reports it present; treat any `integrity-refused` under escalation trigger (4).
- **Oracle:** With Work delivery absent, every manifest file ends on `main` at the path the shared derivation gives, byte for byte, and a tampered shard lands nothing. It cannot settle landing time under a live burst of other pushes; add-only files have no baseline to lose, and the `work` deadline is only observable on a runner.

Table H - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| H1 | In `publish` mode: admit receipts, land them, then build and publish the candidate. The landing runs once before the first candidate is prepared (before the first `candidate()` call in `execute-publisher-command.ts`, which already fetches `main`) and is part of no candidate, so it cannot restart one. `check-only` admits and reports and never lands. | Fowler |
| H2 | Admission is per shard and all-or-nothing, and trusts nothing the artifact supplies except UUIDs and hashes. Required: the archive matches the platform digest and is read once with the real archive reader; the manifest's identity equals the authenticated run, attempt, commit and shard, and its day equals the planner's day; every entry names a registered scope; every member name, target path, directory and writer is recomputed by the Row #2 derivation; no duplicate (scope, file id); every named member exists and its SHA-256 matches; the archive holds no member the manifest does not name. A failing shard lands nothing and is reported by number; its siblings are unaffected. Each guard answers a different question: transport integrity, run binding, permission to write there, content identity. | Fowler |
| H3 | All admitted files form one batch of immutable adds, staged privately at their target paths and landed by `landCompletedMainBatch` (`packages/data-delivery/src/land-completed-main-batch.ts`) under the `work` deadline key in `config/push-retry.json`. `source_tip` is the commit the Work files were produced at (the admitted run's commit, fetched by SHA when the checkout is another commit), because the landing refuses an add whose path already exists at `source_tip`. The committer comes from `config/data-delivery.json` read through the Publisher's base reader. `landed`, `already-on-main` and `no-changes` are success. On `integrity-refused`, the shards owning `refusal_paths` are dropped and reported refused, and the rest are landed with one more call; any other status means the evidence did not land. | Fowler |
| H4 | Publication proceeds whatever the landing returned. The supervised Publisher child appends the outcome (landed, refused shards, or not landed) to the inherited `$GITHUB_OUTPUT` and emits one registered diagnostic code. The publish step gets an `id` and still exits 0, so the site rebuild and bundle gate run; a later step that runs whatever the earlier steps did fails the job when that output says evidence did not land. The Publisher's terminal reply gains no field and no persisted payload is added. | Fowler |
| H5 | From Row #6 the publisher is the only writer of `publication.json`; until then Work's delivery also writes it and the union rule makes the two agree. The publish batch adds a `state` entry (path relative to `state`, bytes, zero items) for each file the landing confirmed present, unioned with the base's entries; it never removes an entry and never adds one for a file that is not on `main`. No production code reads `state` entries (search for `stateFiles`), so a missed entry changes no page and recovery adds it later. | Fowler |
| H6 | Receipts use the existing `work` intake limit keys, applied to the receipts archives on their own; no limit key is added. The archive holds only the manifest and the named files, so its counts and bytes grow by the evidence files only. | Fowler |

Table I - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | One commit: put the evidence in the publish batch | Evidence would join every candidate and every restart, and a bad evidence file would block the digest (escalation trigger 3). | One fewer commit per run, and publication coupled to evidence. | Fowler |
| I2 | One batch per shard so one bad file cannot block its siblings | It brings back one commit per shard, the contention this plan removes; H3's drop-and-retry already keeps one bad file from blocking its siblings. | Count `integrity-refused` over the first weeks of runs; take it if they are common. | Fowler |
| I3 | Serialise overlapping runs with a workflow concurrency group | The design permits overlapping runs (the feed ledger simplification plan rejects its "Serialized workflow or feed-wave ownership publication" option for that reason); serialising delays or cancels scheduled slots, and one slow model run would block every later publication. | Drop that permission; measure how often runs overlap by comparing publish-commit times with run start times in `git log`. | Fowler |

### Row #4 - The console band reads sealed Work evidence

- **Scope:** The band materializer takes the admitted Work files as an overlay on its base listing, so check-only, a publish after a refused landing and a publish after a successful landing compose the same band.
- **Files touched:**
  - `services/digest-publisher/src/materialize-console-inputs.ts`, `services/digest-publisher/src/publisher-base-snapshot.ts` (a method that writes the overlay bytes into the input directory), `services/digest-publisher/src/stage-digest-observations.ts`, `services/digest-publisher/src/prepare-publisher-candidate.ts`, `services/digest-publisher/src/execute-publisher-command.ts`.
  - `services/digest-publisher/src/land-work-evidence.ts` and `services/digest-publisher/src/land-admitted-work-evidence.ts` (the admitted, unrefused files are returned whether or not they landed).
  - `services/digest-publisher/test/materialize-console-inputs.test.ts`, `services/digest-publisher/test/land-work-evidence.test.ts`.
  - `docs/architecture/publishing/console-payloads.md` (the section on where the band reads from).
- **Acceptance gates:** Local: type-check `services/digest-publisher`; run the changed-test selection. In `materialize-console-inputs.test.ts`, on the existing real-Git base: an overlay file for a `summary-quality-evals` day directory over a base without it appears in the materialized inputs; the same path with different bytes keeps the base's bytes; an overlay file outside the directories the band reads is ignored. In `land-work-evidence.test.ts`: the returned files are those of the admitted, unrefused shards, including when the landing failed. CI: selected native suites.
- **Oracle:** The band composed from the overlay over a base lacking the evidence equals the band composed from a base that already holds it. It cannot settle that the band's numbers are right, only that where the evidence lives does not change them.

Table J - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| J1 | `materializeConsoleInputs` takes an optional list of admitted files (target path and bytes). The band reads raw ledger days only for `item-health`, `summary-quality-evals` and `host-fingerprint`; for each of those day directories the entries are the base tree's entries plus the overlay files in that directory, and overlay files elsewhere are ignored. The snapshot's named-file materialization silently skips paths absent from git, so the overlay bytes are written into the input directory by a snapshot method instead. The call chain is `prepare-publisher-candidate.ts`, then `stage-digest-observations.ts`, then `materialize-console-inputs.ts`. | Fowler |
| J2 | The overlay is the admitted, unrefused set Row #3 lands, so the band is a function of the base plus sealed inputs whether or not the landing succeeded. | Fowler |
| J3 | The base wins any path it already holds, and the overlay never holds a shard the landing refused. An overlay file that contradicted the base would otherwise fail the candidate, and publication must not depend on evidence (A4 trigger 3). | Fowler |

Table K - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | No overlay: the band reads only what is on `main` after the landing | It is less code, but check-only no longer predicts publish and a refused landing silently thins the band until recovery. | Collapse this row with that rationale; the cost is a band that can lag its own run after a bad landing. | Fowler |

### Row #5 - Retained recovery admits Work receipts

- **Scope:** Retained recovery admits `work-receipts-N` through the Row #3 admission, so a failed or skipped landing heals within the artifact retention window. The handoff half is Row #5b.
- **Files touched:**
  - `services/digest-publisher/src/restore-digest-inputs.ts` (the inventory selects trusted receipts archives), `services/digest-publisher/src/download-retained-digest.ts`, `services/digest-publisher/src/admit-retained-publisher-source.ts`.
  - `services/digest-publisher/src/admit-work-receipts.ts` (`WorkEvidenceSource`), `services/digest-publisher/src/land-work-evidence.ts` (config from the checkout, writer identity and `source_tip` from the Work run's commit, a report-only switch), `services/digest-publisher/src/land-admitted-work-evidence.ts` and `services/digest-publisher/src/collect-work-receipts.ts` (renamed from the current-run names), `services/digest-publisher/src/admit-current-publisher-source.ts`, `services/digest-publisher/src/execute-publisher-command.ts`.
  - `.github/workflows/digest-recovery.yml` (the recover step gets an `id` and the same later step that fails the job when evidence did not land).
  - `services/digest-publisher/test/restore-digest-inputs.test.ts`, `services/digest-publisher/test/land-work-evidence.test.ts`.
  - `docs/reference/github-actions.md` (Assembly recovery), `docs/architecture/publishing/committing.md`.
- **Acceptance gates:** Local: type-check `services/digest-publisher`; run the changed-test selection. In `restore-digest-inputs.test.ts`: a receipts archive is selected beside `items-N`; an expired, foreign, old, wrong-digest, unplanned, non-canonical or duplicated receipts archive is left out and refuses nothing. In `land-work-evidence.test.ts`, with a real bare origin: a Work run's commit that is not the checkout is the baseline while config comes from the checkout; a report-only run admits, reports a refused shard and pushes nothing. CI: selected native suites.
- **Oracle:** Retained admission yields the same admitted set the scheduled run admits for the same Work attempt. It cannot settle how the platform behaves for an expired artifact; a retained run past retention is refused as it is today.

Table L - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| L1 | Retained: the run's artifact inventory selects `work-receipts-N` beside `items-N` under the same checks (platform digest, run, commit, created after the run started). The Work run's commit is fetched by SHA when it is not the checkout, so it can serve as `source_tip` (H3); config still comes from the checked-out revision. | Fowler |
| L2 | Handoff: each shard entry in `work-evidence.json` gains a required, nullable receipts reference (the existing artifact reference shape; null when the shard uploaded none), verified like the items archive against its terminal job. `DIGEST_STAGE_EVIDENCE_VERSION` takes a new date stamp; Plan evidence and Work evidence share it and move together; readers accept only the new stamp. This is Row #5b. | Fowler |
| L3 | Both modes feed the Row #3 admission with the identity read from the authenticated source, never from the archive. `check-only` admits and reports; `publish` lands. | Fowler |
| L4 | Evidence is never required to recover an edition. A missing, expired, duplicated, unplanned or mismatched receipts archive leaves out that shard's evidence and the edition still publishes, matching today's non-fatal Work record step. This supersedes an earlier wording that refused unplanned names, which would have let an evidence artifact block an edition. | Fowler |
| L5 | Row #5 ships as two PRs, retained first. Row #6 needs only the retained half: an independent Work execution never delivered, so nothing in the handoff path changes when scheduled Work stops delivering. | Fowler |

Table M - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Accept the previous evidence stamp beside the new one | The contract declares `current_only` so an old stamp is never inferred; a second accepted stamp needs a rule telling "already delivered by Work" from "lost". | A second schema branch and its tests; it only matters for handoffs of Work runs from the retention window around the cutover. | Fowler |

### Row #5b - Handoff recovery admits Work receipts

- **Scope:** A handoff recovery admits each shard's receipts through the same admission, using a nullable receipts reference in the Work evidence index.
- **Files touched:**
  - `packages/common-contracts/src/schemas/digest-stage-evidence.schema.ts` (the new stamp, one-line changelog entries, the receipts reference, both references bound to the Work attempt).
  - `services/digest-worker/src/write-digest-work-index.ts`, `services/digest-publisher/src/read-digest-handoff-actions.ts`, `services/digest-publisher/src/resolve-digest-artifact-inputs.ts`, `services/digest-publisher/src/admit-publisher-source.ts`.
  - `packages/common-contracts/test/digest-stage-evidence.schema.test.ts` (new), `services/digest-publisher/test/independent-digest-stages.test.ts`, `services/digest-publisher/test/sealed-work-receipts.ts` (members builder).
  - `docs/reference/github-actions.md` (Independent Digest executions), `docs/architecture/contracts/schemas.md` (`work-evidence.json`), `docs/architecture/publishing/committing.md`.
- **Acceptance gates:** Local: type-check `packages/common-contracts`, `services/digest-publisher` and `services/digest-worker`; run the changed-test selection. In `digest-stage-evidence.schema.test.ts`: an index with the new stamp and a nullable receipts reference is accepted; an index with the previous stamp or without the reference is refused; a receipts reference from another run or attempt, or one that repeats an items archive, is refused. In `independent-digest-stages.test.ts`, on the replay of an independent Plan and Work: the index names each shard's receipts archive (null where a shard has none); the handoff returns them with the Work run's identity and commit; an archive whose bytes differ from its platform digest leaves out that shard's evidence, marks the receipts unavailable and refuses nothing. The version stamp, one-line changelog entries and read rule are updated with the contract. CI: selected native suites.
- **Oracle:** For one Work attempt, handoff admission yields the same admitted set as the scheduled run. It cannot settle how in-flight handoffs written before the merge behave: they are refused by the new stamp (M1).

## 4. Switch and retire

### Row #6 - Work stops delivering

- **Scope:** One PR removes Work's Git delivery, its enabling flag and its write token, after recovery can heal a failed landing.
- **Files touched:**
  - `services/digest-worker/scripts/run-digest-work-job.ts` (the delivery block, the flag, and the imports only delivery uses).
  - `.github/workflows/digest.yml`, `.github/workflows/digest-work.yml` (the flag in both; `permissions: contents: read` on the scheduled `work` job).
  - `docs/reference/github-actions.md`, `docs/architecture/publishing/committing.md` (the deadline section, the landing paragraph and the Work adapter), `docs/architecture/publishing/publication-inventory.md` (the publisher is now the only writer of the inventory), `docs/architecture/contracts/ledger-registry.md` and `docs/concepts/pipeline-loop.md` (who delivers Work's files).
- **Acceptance gates:** Local: type-check `services/digest-worker`; run the changed-test selection. No new test: `recordWorkShardEvidence` takes no repository, origin or credential, so a push is impossible by construction, and its existing real-shard case in `digest-shard.test.ts` already shows it completes and stages the archive. No test reads a workflow file. CI: selected native suites. Observation, not a gate: after the merge, over the next scheduled runs read `git log` for commits whose subject starts `work:` (expect none after the merge time), confirm each shard's manifest files are on `main` after Assembly, and read the Assemble outcome. When any is wrong, revert this row's commit, which restores delivery because the delivery module is intact, and open a scope change.
- **Oracle:** `record` completes with pushes impossible, and the platform enforces it with a read-only token. It cannot settle that no future code adds a Work writer; the read-only token turns that into a loud failure.

Table N - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| N1 | One PR removes the delivery call and its settings load, `WORK_DELIVERY_ALLOWED` in the script and both workflows, and the `digest_work_delivery_completed` event, and gives the scheduled `work` job `permissions: contents: read`; the step is renamed to say it records and does not deliver. Removing the flag without the token, or the reverse, leaves a state nobody designed. | Fowler |
| N2 | The delivery module stays until Row #7, so reverting this row restores delivery with one revert. | Fowler |
| N3 | Starts only after Rows #3 and #5 are on `main`: recovery must be able to heal a failed or skipped landing before Work stops delivering. | Fowler |

Table O - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| O1 | Keep Work delivery as a fallback when Assembly does not run | It keeps the write token and the coupling this plan removes. | Count scheduled runs whose Assemble job was skipped or failed (Actions API); take it if evidence loss exceeds what recovery within the retention window can heal. | Fowler |
| O2 | Switch shard by shard | It doubles the states under test and buys nothing the single switch does not. | A per-shard flag and a mixed-state oracle. | Fowler |

### Row #7 - Delete the Work delivery module

- **Scope:** Delete the Work delivery module and its test once Row #6 has run on scheduled runs.
- **Files touched:** `services/digest-publisher/src/deliver-work-receipts.ts`, `services/digest-publisher/test/deliver-work-receipts.test.ts`, `docs/architecture/publishing/committing.md` (the Work adapter section and the Work deadline sentence).
- **Acceptance gates:** Local: type-check `services/digest-publisher` and `services/digest-worker`; run the changed-test selection. Before the test goes, confirm Row #3's cases cover verification failure, the inventory upsert with unrelated entries preserved, and an idempotent landing. CI: selected native suites. Start only after at least one scheduled run completes after Row #6 with no `work:` commits on `main` and every shard's evidence landed.
- **Oracle:** A search of the tree for `deliverWorkReceipts`, `deliver-work-receipts`, `WORK_DELIVERY_ALLOWED` and `digest_work_delivery_completed` finds history and nothing else. It says nothing about runtime; Row #6's observation did.

Table P - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| P1 | The two-worker race case is deleted with its subject: concurrent Work commits no longer exist. The cases that guarded the behavior Assembly now owns live in Row #3. | Fowler |

Table Q - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| Q1 | Keep the module as an unused fallback | Dead code with a test that keeps a deleted behavior alive. | Maintain tests and a token path nothing calls. | Fowler |
