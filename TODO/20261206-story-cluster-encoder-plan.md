# Cluster stories: put event membership behind a local API

**Last Updated**: 2026-12-07

**Level**: 5 - new service boundaries, a coordinated contract cutover and a separate release decision.

## 0. Operating contract

Table A - Scope

| Id | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Fold more reports of one event without folding different events or making the browser do more work. |
| A2 | Hard scope - in | - One API computes event membership; one API encodes text.<br>- Assembly gives active clusters persistent IDs.<br>- Fix pinned encoder startup, then check real membership and job cost before cutting over consumers and names together. |
| A3 | Chosen strategy | Proposed Fowler ruling: `cluster-stories` computes membership, the nightly draw and candidate UUID changes; `text-encoder` only returns vectors. Assembly alone accepts and publishes UUID state. Top Stories still only picks leads. Scheduled consumers still use the direct path. |
| A4 | ESCALATE triggers | (1) Stop before departing from either interface declared below. (2) Live activation requires the Row 4 real-service check and separate explicit approval. (3) Stop on a scope/trust change or incompatible retained-data reader. Keep user decisions out of code and docs. |
| A5 | Execution | Autonomous orchestrator per [execute-a-plan.md](../docs/how-to/execute-a-plan.md). Parallel N = 1: the APIs, startup fix and cutover are ordered. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates where it pays; parallel N = 1; consult only where answers change the code; AUTO-merge on green gates subject to section 0.

Table B - Out of scope

| Id | What is out | Cost of leaving it out | What would bring it in |
| --- | --- | --- | --- |
| B1 | Browser search changes, vector persistence and historical backfill | Build jobs encode their window again; old editions keep their results. Browser search keeps small MiniLM. | A separate decision with measured runner savings or a demonstrated search gain. |
| B2 | BERTopic, supervised classifiers and full research pipelines | This finds one occurrence, not broad topics or multi-event stories. | A named topic consumer after copy and event reconciliation. Share only optional versioned source evidence; no topic assignments or new ID in this plan. |
| B3 | Public/remote inference or a daemon shared by jobs | Each job pays its own startup. | A new trust and deployment design with a named consumer; article text stays on the run owner's machine. |

### Contracts before work

Table C - Boundaries and their consumers

| Id | Boundary | Contract |
| --- | --- | --- |
| C1 | Both services | Use FastAPI/Uvicorn via `services/local_api_host`: strict Pydantic requests, replies, refusals, health and settings; fixed `/api/2026-12-06/` routes, separate schema version/changelog, dated OpenAPI per service. Follow `services/top-stories/src/create-top-stories-app.ts`, `services/top-stories/src/load-top-stories-config.ts` and `services/top-stories/src/create-top-stories-event.ts` for bounds, exact paths, no-store, trace and safe events, not Hono. |
| C2 | Job owns the processes | Start the encoder before the cluster service; verify PID, private lease and recipe at readiness; stop in reverse on success, failure or cancellation. Bound body, response, items/pairs, work, startup and shutdown in committed settings. Bind loopback; refuse browser origins, wrong hosts, unowned requests and redirects. No request can choose a fetch URL, file, executable or model. No text, vectors, input IDs, secrets or raw errors in logs; validate body-free CloudEvents and link operations by trace. |
| C3 | Encoder -> cluster service | `POST /api/2026-12-06/encode-texts` takes ordered text only and returns one checked vector or typed skip per position, with encoder identity. `GET /api/2026-12-06/get-text-encoder-health` and `GET /api/2026-12-06/get-text-encoder-schema` complete its surface. Lock one verified text-only preset at startup; no per-request model or purpose. Count prefix and specials; refuse over-cap text without truncation. Wrong assets or runtime fail startup. |
| C4 | Cluster service -> Assembly | `POST /api/2026-12-06/cluster-stories` takes bounded articles, Assembly's trusted cutoff, base/delivery identity, E2's newly admissible keys and the validated accepted active slice. Returns full membership before projection, anchors, lead signals, skips, recipe identity and candidate UUID changes bound to that base. No vectors or service writes. `GET /api/2026-12-06/get-cluster-stories-health` and `GET /api/2026-12-06/get-cluster-stories-schema` complete the surface. |
| C5 | Settings | `config/cluster-stories/settings.json` selects a typed `recipe_file` under `config/cluster-stories/presets/` for representation, thresholds, 36-hour window and time knobs. Its typed `encoder_preset_file` under `config/text-encoder/presets/` pins revision, artifact sizes/hashes, prefix, width, cap and runtime; the listener has `config/text-encoder/settings.json`. Bounds and positive `inactivity_hours` are validated config; start expiry at the window length, never wider. Default time weight is zero. |
| C6 | Nightly draw | `POST /api/2026-12-06/draw-story-pairs` takes the bounded article window and verified draw inputs. Expose the existing canonical pool, histogram and draw from `backend/idhazh/stages/pick_item_pairs.py:265-303`; return only sampled pairs, histogram and draw provenance, not all pairs. Reuse the recipe and pair scorer. Council's `content-similarity-judge` uses one configured LLM in both orders, not a panel; it never assigns membership or tunes the live floor. Keep scores recipe-scoped. |
| C7 | History and release | Keep Digest and Top Stories wire unchanged; neither consumes a UUID. Switch the current observation names together; reuse the registered writer, publisher, compactor and Explorer, retaining historical observations at their original paths as read-only evidence. No aliases for live code, history rewrite or MiniLM fallback. |

Table D - Reuse vs new, verified at `23f11f9854742f9a9649ce8f9c7e31847cdf4186`

| Id | Reuse as shipped | Add only |
| --- | --- | --- |
| D1 | `backend/idhazh/assemble.py:750-789,1258-1443` owns the pair vetoes and guarded centroid; move it and its existing tests. | Expose complete membership before outlet dedup and capped links at lines 1423-1436. No new scoring engine. |
| D2 | `backend/idhazh/stages/assemble.py:386-441` sends the result to Top Stories. `services/top-stories/src/select-top-stories.ts:388-405` indexes incoming anchors/members; its watchlist and leads are independent. | Assembly projects that one result onto the current contract. No selector change without a named consumer. |
| D3 | `config/ledgers.json:62-73` registers aggregate observations with raw and packed files, bound to digest revision/hash. Lead and selection-run observations also lack lifecycle state. | Register one active `story-clusters` ledger in `config/ledgers.json`. Assembly writes under `state/raw/story-clusters/`; Gardener packs into `state/compact/story-clusters/` through `config/gardener/compact-story-clusters.json`. The accepted observation carries both UUID slices. |

Table E - Candidate UUID changes; Assembly owns acceptance

| Id | Rule | Contract |
| --- | --- | --- |
| E1 | One accepted ledger row | Keep counts and a versioned `active` slice (cutoff, UUIDs, canonical keys and first accepted UTC times) beside `lifecycle` in the same digest-bound observation. Assembly loads the latest settled row on the accepted base by named UTC dates under finite retention; accept empty only after a complete read finds no retained row. No matching from lifecycle history, separate snapshot, second ledger, UUID service or cross-run cache. Expiry is last acceptance plus inactivity; exclude at equality and prune on live publish. UUID supersedes the draft ULID. |
| E2 | Real activity only | Check fresh eligible reports against the accepted base's bounded published ledger before overlaying drafts; fail if evidence is incomplete. Count one canonical key, not repeated placements (first accepted placement wins, then item ID). Use one trusted UTC cutoff no earlier than the base. Only landing admits reports. An in-window late report may extend an active ID or start a different ID after expiry; replay, repeat, backfill, check-only and out-of-window deliveries cannot refresh or revive it. |
| E3 | Match and settle | On fresh admissions match full groups to unexpired IDs one-to-one: most shared keys, earliest member acceptance, then UUID and sorted group keys. One heir per split; retire merged IDs without heirs. Unobserved live keys stay with the heir or highest-ranked claimant; untouched IDs keep their clocks. For a new group or live split mint UUIDv5 from fixed namespace, accepted base, source delivery and sorted keys. Never give a split fresh report times. |
| E4 | Publish once | Assembly validates the candidate against its base, cutoff and admitted reports; the existing publisher commits the row and digest together. On conflict reuse the callback at `backend/utilities/digest_assemble.py:374-423`: reread the winner's matching slice and same-day evidence and regenerate. Same base, cutoff and delivery reproduce the candidate; a landed retry adds no admission. The service never owns accepted state. |
| E5 | Retained UUID evidence | `lifecycle` records changed UUIDs: `cluster_id`, active/expired/merged state, UTC change, last-report and expiry times, and survivor UUID for a merge. No vectors, text or keys. Next live publish records expiry at its deadline. Settlement by date carries prior same-day entries forward, updates active entries and preserves terminal ones. Refuse overflow at the configured per-day cap. Reports read named dates/ranges; existing retention and compaction keep the cumulative winning row. |

## 1. Status Reckoner

Table F - Pull requests

| Id | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | 1 | Serve verified text vectors | - | A | DONE | text-encoder-api | - | Text encoder API |
| F2 | 2 | Serve the real event-cluster policy | 1 | B | DONE | cluster-stories-api | - | Cluster stories API |
| F3 | 3 | Fix pinned Gemma startup on CPU | 2 | C | DONE | silver-fiesta | - | Gemma encoder runtime |
| F4 | 4 | Cut over consumers and release the qualified recipe | 3 | D | IN-FLIGHT | bookish-garbanzo | - | - |

## 2. Encoder
### Row #1 - Serve verified text vectors

- **Scope:** Give the cluster service a real bounded encoder and verifiable cost events.
- **Files touched:**
  - `services/text-encoder/pyproject.toml`, `services/text-encoder/uv.lock`, `services/text-encoder/src/text_encoder/declare_contracts.py`, `services/text-encoder/src/text_encoder/load_preset.py`.
  - `services/text-encoder/src/text_encoder/encode_texts.py`, `services/text-encoder/src/text_encoder/create_app.py`, `services/text-encoder/src/text_encoder/__main__.py`, `services/text-encoder/src/text_encoder/own_encoder.py`, `services/text-encoder/scripts/prepare_artifacts.py`.
  - `config/text-encoder/settings.json`, `config/text-encoder/presets/embeddinggemma-2.json`, `services/text-encoder/tests/test_api.py`, `.github/workflows/ci.yml`, `docs/reference/api-routing.md`.
- **Acceptance gates:** Local: `uv lock --locked --project services/text-encoder` and frozen `test_api.py`; use contract constants and settings. CI: real Linux Uvicorn exchange with committed MiniLM replay-control weights, including at/over context, refused input, bad assets, wrong child and cleanup. Verify real Gemma startup in Row 3.
- **Oracle:** In-budget positions yield valid vectors in order even beside a refused over-cap position; neither wrong assets nor a foreign listener can become ready. This does not measure model quality.

Table G - Decisions: encoder

| Id | Decision | Authority |
| --- | --- | --- |
| G1 | First contender: pinned `google/embeddinggemma-2`, text only, with revision/prefix from `config/encoder-comparison.json` and the matching hashes from `config/story-runner.json`. Use isolated frozen CPU dependencies. Emit tokens actually encoded, successful text count, forwards, inference and request wall time, and skips; failed or padding tokens are not successful work. | Proposed Fowler ruling |

- **Rejected alternative:** Load the model in Assembly: saves a local hop but makes every caller carry the inference stack and share its failure and memory budget (Fowler).

## 3. Event membership
### Row #2 - Serve the real event-cluster policy

- **Scope:** Expose the real centroid, bounded draw and stateless candidate UUID reducer without enabling publication.
- **Files touched:**
  - `services/cluster-stories/pyproject.toml`, `services/cluster-stories/uv.lock`, `services/cluster-stories/src/cluster_stories/declare_contracts.py`, `services/cluster-stories/src/cluster_stories/load_settings.py`, `services/cluster-stories/src/cluster_stories/cluster_window.py`, `services/cluster-stories/src/cluster_stories/draw_story_pairs.py`, `services/cluster-stories/src/cluster_stories/resolve_cluster_ids.py`, `services/cluster-stories/src/cluster_stories/create_app.py`, `services/cluster-stories/src/cluster_stories/__main__.py`, `services/cluster-stories/src/cluster_stories/own_services.py`.
  - `services/cluster-stories/tests/test_api.py`, `services/cluster-stories/tests/test_cluster_window.py`, `services/cluster-stories/tests/test_uuid_lifecycle.py`, `config/cluster-stories/settings.json`, `backend/idhazh/assemble.py`, `backend/idhazh/stages/pick_item_pairs.py`, `.github/workflows/ci.yml`, `.github/workflows/digest.yml`, `.github/workflows/digest-recovery.yml`, `.github/workflows/llm-council.yml`, `docs/reference/api-routing.md`.
- **Acceptance gates:** Local: frozen service tests and `python -m pytest -n 0 backend/tests/pipeline/test_top_stories_api.py`. CI: real exchange through both APIs; cover guarded membership, encoder failure and parity of the bounded draw/histogram without a full pool reply. Use contract constants and settings.
- **Oracle:** The moved policy feeds the real selector and reproduces the existing draw from the same inputs. The stateless reply keeps UUID across anchor change and UTC rollover, excludes it at expiry and proposes a different UUID for a genuinely new later report. Merge/split ties are order-independent. This does not prove publication safety.

Table H - Decisions: policy

| Id | Decision | Authority |
| --- | --- | --- |
| H1 | Move Function and its tests in a separate commit within this PR. Both operations use the moved pair function, and the nightly operation runs the one existing draw. Keep the scheduled paths until release without another algorithm or fallback. | Proposed Fowler ruling |

- **Rejected alternative:** Put centroid policy in the encoder or duplicate it for replay: either couples model changes to membership or spends a second implementation and parity tests on every change (Fowler).

## 4. Encoder startup
### Row #3 - Fix pinned Gemma startup on CPU

- **Scope:** Install the processor's required vision imports for the pinned text-only recipe. Keep its inputs, thresholds, callers and settings unchanged.
- **Files touched:**
  - `services/text-encoder/pyproject.toml`, `services/text-encoder/uv.lock`, `services/cluster-stories/pyproject.toml`, `services/cluster-stories/uv.lock`.
  - `docs/architecture/text-encoder.md`, `docs/architecture/cluster-stories.md`.
- **Acceptance gates:** Validate both locks with `uv lock --locked` and verify that selecting `--extra gemma` resolves compatible CPU Torch and TorchVision wheels. Keep the existing Linux CI service checks. Reuse Row 1's asset preparation and owned encoder for one start, encode and shutdown; reuse saved Linux proof for the same runtime where applicable.
- **Oracle:** The pinned preset reaches verified readiness, returns a valid vector of the declared width and stops cleanly within the configured bounds. This is a startup check, not a quality finding or activation.

## 5. Cutover
### Row #4 - Cut over consumers and release the qualified recipe

- **Scope:** Replace the live direct path and names in one coordinated release. Check the pinned full-summary recipe through the real services before activation; live activation remains a separate decision.
- **Files touched:**
  - `backend/idhazh/stages/assemble.py`, `backend/idhazh/stages/pick_item_pairs.py`, `backend/idhazh/assemble.py`, `backend/idhazh/ask_top_stories.py`, `backend/idhazh/similarity/thresholds_in_force.py`, `backend/utilities/digest_assemble.py`, `backend/utilities/digest_publish.py`, `backend/utilities/digest_recover.py`, `backend/tests/workflows/test_publication_conflict.py`, `backend/tests/pipeline/test_cluster_stories_api.py`, `backend/tests/gardener/tasks/test_compaction.py`.
  - `backend/idhazh/contracts/__init__.py`, `backend/idhazh/contracts/ledger_name.py`, `backend/idhazh/contracts/story_clusters_row.py`, `backend/idhazh/telemetry/publish/story_clusters.py`, `backend/idhazh/ledger/keys.py`, `backend/idhazh/ledger/staging.py`, `config/idhazh.json`, `config/appearance.json`, `config/ledgers.json`, `config/gardener/config/idhazh_gardener.json`, `config/gardener/compact-story-clusters.json`, `config/cluster-stories/settings.json`, `config/cluster-stories/presets/initial.json`.
  - `packages/common-contracts/src/schemas/envelope.schema.ts`, `frontend/src/lib/console/queries/model.ts`, `frontend/src/lib/console/model/slice.ts`, `frontend/src/lib/console/model/StoryClusters.svelte`.
  - `.github/workflows/digest.yml`, `.github/workflows/digest-recovery.yml`, `.github/workflows/llm-council.yml`, `docs/architecture/publishing/autotune-content-similarity.md`, `docs/architecture/contracts/ledger-registry.md`. Before dispatch record exact additional matches from the producer, registry, compaction, bindings, views, tests and docs; exclude historical blobs.
- **Acceptance gates:** Local: `npm run test:changed -- --list` from `frontend/`, then focused Assembly, recovery/regeneration, Council draw, real Top Stories and retained-reader tests; browser smoke for Explorer. CI: real services and current/retained fixtures. Before activation, run one bounded job-shaped window through the owned APIs without publishing. Use `frontend/public/digest/2026/12/05/digest.json` and only the preceding UTC days the configured window needs. Group the two reports of the encryption-readiness programme (`ai-q4je1gkpbtafstnc`, `business-economy-yk3hx6t8k18dtm41`) but keep the separate banking encryption guidance (`business-economy-2c4cdz61v58h1nyh`) out of that group. Check typed skips and compare measured startup, request and shutdown times, total job wall time and peak memory against the configured limits and target runner. Observe the next scheduled run only after activation; do not dispatch a writer to pass.
- **Oracle:** A restarted publication loser adopts the winner's UUID; retry or backfill cannot refresh it. `test_expired_cluster_remains_traceable_after_compaction_but_cannot_match` expires an ID, settles a later same-day revision and runs real compaction: lookup by date retains the terminal ID/times, but the matching slice cannot return it. Assert merge retirement retains its survivor UUID too. This does not prove lifetime URL uniqueness or retention beyond the configured window.

Table I - Decisions: release

| Id | Decision | Authority |
| --- | --- | --- |
| I1 | The saved 05 Dec current-path baseline kept the known same-event pair separate. Hold activation if the focused check misses it, folds the lookalike or exceeds job bounds. Reuse the observation writer for distinct completed article counts linked to digest, recipe and task receipt. Remove direct Assembly calls and unreferenced names. Hold publication or revert the release without undoing accepted state; no MiniLM fallback. | Separate activation decision |

- **Follow-up:** If larger windows make repeated full-window encoding costly, compare one Assembly and conflict retry with and without reusing recipe-scoped vectors on the production runner. Price the saved time, invalidation and storage cost before deciding whether to store them. This cutover does not persist vectors.
- **Rejected alternative:** Keep both live paths or rename archived bytes: the first doubles policy/provenance checks; the second costs an archive rewrite and breaks retained references (Fowler).
