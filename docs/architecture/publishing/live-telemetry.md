# Live telemetry snapshots

**Last Updated**: 2026-12-28

How uncompacted intraday ledger rows reach the Data explorer and eligible
Console panels before daily compaction runs, without duplicating packed days.

## Architecture and data flow

Daily compaction runs once per UTC day under [Idhazh Gardener](idhazh-gardener.md)
and leaves the current day (and any uncompacted recent days) in `state/raw/`.
The live telemetry pipeline bridges that gap by publishing a small, read-only,
ephemeral Parquet snapshot of uncompacted tail days to a single-commit orphan
branch. One job-local TypeScript API, `services/live-telemetry`, builds, pushes
and records it ([routes](../../reference/api-routing.md#current-live-telemetry-family)).

1. **Snapshot builder ([`build-live-snapshot.ts`](../../../services/live-telemetry/src/build-live-snapshot.ts))**:
   - Reads `config/ledgers.json` and selects every ledger with
     `publish_to_data_explorer: true` and `grain: "raw-and-compact"`.
   - For each consented ledger, reads only the three named compact indexes
     (`daily.json`, `monthly.json`, `yearly.json`) to compute `compact_through`,
     the newest compacted UTC calendar day (`YYYY-MM-DD`), or `null` when the
     ledger has never been compacted.
   - Computes the exact bounded candidate UTC days strictly after
     `compact_through` up to UTC today, capped to at most
     `ledger.live_max_tail_days` days (default `7`; Guardrail #12). Git lists
     only those `state/raw/<prefix>/<YYYY>/<MM>/<DD>/` folders in the checked-out
     commit; `state/raw/` is never walked.
   - Copies each day's files into a scratch folder and packs them into
     `state/live/<prefix>/<YYYY>/<MM>/<DD>.parquet` with the shared ledger writer,
     the packer compaction uses, so planner and other ledgers settle by the same
     declared rules. Source raw files are never modified.
   - A planner file with the current envelope and an older row-version
     stamp is omitted by the current full-row reader. A mixed day's index still
     counts it in per-day `set_aside`, and the path is named in a
     `live_snapshot_input_skipped` event, but it is not an operational run
     failure. The remaining current rows are packed.
   - An unexpected unreadable file is left out, counted in run-wide
     `set_aside_count` and per-day `set_aside`, and named in a skipped-input
     event. The rest of the day is packed.
   - Writes `state/live/index.json`, validated through
     [`LiveIndexSchema`](../../../packages/common-contracts/src/schemas/live-index.schema.ts),
     omitting ledgers that have no settled live days.

2. **Single-writer orphan branch publisher
   ([`publish-live-snapshot.ts`](../../../services/live-telemetry/src/publish-live-snapshot.ts))**:
   - Invoked by `.github/workflows/live-telemetry.yml` under concurrency group
     `live-telemetry` (`cancel-in-progress: false`).
   - Triggers on `workflow_run` completion of `Content refresh`, `LLM-COUNCIL`,
     `Idhazh Gardener`, and `Pages publication` on `main`, an hourly UTC schedule
     (`50 * * * *`), and manual dispatch on `main`.
   - Before an automatic build, `name-live-delivery` looks for an exact cache key
     for the UTC window, config and writer revision, named compact indexes, exact
     raw day trees, and live branch tip. On a hit, the run logs a skip without a
     build or run record. Manual dispatch bypasses this check.
   - Reads `ledger.live_branch` (default `live-telemetry`) and refuses `main`,
     full ref names, or any branch matching the remote default branch.
   - Compares the freshly built snapshot against the current remote branch tip
     before writing a commit, including `live-telemetry-runs`. A day is unchanged
     when its row count, `set_aside` count and row digest match the branch's
     file. When `max_tail_days`, every ledger watermark and every day are
     unchanged, the publisher reports `unchanged` and skips pushing.
   - Writes the JSON publish report to `backend/var/live-telemetry-result.json`,
     then `record-live-run` runs under `if: always()` to append one
     `live-telemetry-runs` row (`pushed`, `partial_failure`, `unchanged`, `failed`,
     or `cancelled`) to `state/raw/live-telemetry-runs/` through
     [native main delivery](committing.md#commit-an-exact-base-batch). Only a
     confirmed landing emits `record_base` and `record_commit`: the actual parent
     and candidate of the run-record append, not the later `main` tip that may
     have confirmed it.
   - After a successful record step, publishes once more to include that
     completed run. This pass does not overwrite the first publish report or
     record another run. It saves evidence only for a complete delivery whose
     inputs match a committed tree, including the new run record. A partial build
     or a change to the selected source paths during recording does not establish
     a match. Run-record changes can refresh the branch without increasing the
     reported count of changed content ledgers.
   - Otherwise, writes blobs and a parentless commit tree using a private
     `GIT_INDEX_FILE` and pushes with `--no-thin --force-with-lease`. Keeping
     the branch parentless bounds its history to exactly one commit. The
     workflow uses the default `GITHUB_TOKEN`, so pushes to the live branch
     never trigger CI or site workflows.

3. **Data explorer and Operations live overlay (`frontend/src/lib/data/`)**:
   - `frontend/src/lib/data/live-index.ts` mirrors `LiveIndexSchema` and its
     stamp, held in step by `frontend/tests/live-telemetry.spec.ts`.
   - Data explorer (`ask-reader.ts`) and the shared panel reader (`panel-handoff.ts`)
     share manifest validation and live file addressing in `live-overlay.ts`.
     Eligible chart ledgers use the live path by default.
     Its [packed-to-live handoff](how-the-query-door-answers-a-panel.md#the-packed-to-live-handoff)
     checks the archive for recent days packed after the site's last deploy
     before appending the provisional snapshot.
   - `fetched-bytes.ts` (`liveBytes`) fetches `state/live/index.json` and live
     Parquet files from `ledger.live_base_url` with `cache: 'no-store'` and no
     direct range address; only fetched buffers reach DuckDB-Wasm.
   - `asset-base.js` (`liveOrigins()`) adds the configured origin to the
     published page's `connect-src` CSP directive automatically.
   - When `ledger.live_base_url` is empty, or when offline test fixture mode
     sets `__ARCHIVE_BASE_URL__ = ''` without an explicit `__LIVE_BASE_URL__`,
     live reads are disabled.

## Day handoff and deduplication

Compact indexes are always authoritative for every day they cover. When the
Data explorer plans a query over `[from, to]` for a ledger:

- Compact owns every day `<= compact_through` (the newest day named by the
  ledger's compact indexes).
- Live owns only days `d` in `state/live/index.json` where `d >= from`, `d <= to`,
  `entry.rows > 0`, and `(compact_through === null || d > compact_through)`.

Consider a UTC day rollover:

1. **Intraday (12 Nov UTC):** `10 Nov` is compacted (`compact_through = 2026-11-10`).
   `state/live/index.json` lists `11 Nov` and `12 Nov`. A query over `10 Nov` to
   `12 Nov` binds one DuckDB view combining the compact `10 Nov` Parquet and
   the live `11 Nov` and `12 Nov` Parquets via `UNION ALL BY NAME`, and labels
   the answer with a provisional live-data note for `11 Nov` to `12 Nov`.
2. **Compaction handoff race (13 Nov UTC):** Gardener compacts `11 Nov` on
   `main` (`compact_through = 2026-11-11`) before the next `Live telemetry`
   run refreshes the orphan branch, so `state/live/index.json` still lists `11 Nov`
   and `12 Nov`. Because the explorer enforces `d > compact_through` against
   the compact indexes it just read, `11 Nov` is served exclusively from
   compact and the stale live `11 Nov` file is never fetched. `12 Nov` is
   served from live. Zero rows are duplicated.
3. **Uncompacted ledger (`compact_through = null`):** A newly onboarded ledger
   with no compact indexes yet still answers queries and supplies its column
   rail schema from its live Parquet files instead of returning `missing`.
4. **Failure handling:** HTTP `404` on `state/live/index.json` degrades cleanly to
   compact-only (the live branch may not exist yet). Malformed JSON, an
   unsupported or newer stamp, or a non-404 fetch error logs a `[ledger]`
   warning and returns `unreachable` so corruption is never silently masked.

## Configuration

All live-telemetry knobs live under `ledger` in `config/idhazh.json`. The
publisher reads them in `services/live-telemetry/src/read-live-settings.ts`, and
`LedgerConfig` (`backend/idhazh/contracts/knobs/ledger.py`) validates the same
block when Python loads the file. `config/live-telemetry.json` holds the API's
request, Git timeout and logging bounds.

| Key | Default | Role |
| --- | --- | --- |
| `ledger.live_base_url` | `""` | Optional HTTPS prefix for `state/live/index.json` and live daily Parquet files; empty disables live reads. |
| `ledger.live_branch` | `"live-telemetry"` | Orphan branch published with one parentless commit; refuses `main` and the remote default branch. |
| `ledger.live_max_tail_days` | `7` | Bounded UTC lookback ceiling (`1..31`) scanned strictly after `compact_through` per ledger. |

## Design rationale

**A completion says when to look; committed inputs say whether anything changed.**
Producer completions are timely signals to read `main` after the writers have
had a chance to land their results. A failed producer can leave diagnostics,
and compaction can end a day's live coverage without adding raw rows. Pages
records outcomes even when deployment is skipped, fails, or is cancelled.
Refreshing after Pages completes makes those outcomes visible to Operations
without waiting for an unrelated producer. Workflow success and deployment
success are not substitutes for checking what was committed.

The hourly check reconciles the UTC day boundary, missed completion signals,
and input changes that have no producer signal. Manual dispatch lets an
operator reconcile on demand. Path-filtered push triggers are not a
substitute: the producers' default-token commits do not start push workflows.
An early check saves the build only when the live branch is proven current.
Missing or evicted evidence means rebuild, not skip. The comparison after a
build still avoids pushing identical output on a cache miss.

**Publish the run record without a recursive trigger.** Live telemetry records
its first publish result, then makes a final pass to include that record even
if no content ledger changed. The final pass writes no run record, and neither
pass starts another workflow. Open Console pages keep their read session
until **Refresh telemetry** is used; publishing does not push updates to a tab.

**An expected historical row format is a data gap, not a workflow fault.**
Live telemetry follows the planner's current-only full-row rule: a stored file
with the current envelope but an older row version cannot contribute rows
to the live Parquet. That deterministic omission remains visible in the day's
`set_aside` count and can be certified from the exact inputs; it does not
inflate the run's operational `set_aside_count`. Corrupt current files,
unreadable indexes and genuine settlement failures still prevent complete
delivery certification.

**An unchanged day keeps the file the branch already holds.** The shared Parquet
writer orders footer keys at random, and planner files carry random file ids, so
the same rows never build the same bytes twice. A day whose row digest matches
is pushed as the branch's existing object, so its bytes and hash, and with them
the browser cache entry, change only when its rows do.

**Settled daily Parquet on a single-commit orphan branch avoids main-branch bloat and browser fan-out.**
Several alternatives were weighed against static-first publication (Guardrail #1)
and bounded reads (Guardrail #12):

- *Committing live Parquet snapshots to `main`* would add hourly binary rewrites
  to permanent Git history and create push contention with `Content refresh`,
  `LLM-COUNCIL`, and `Idhazh Gardener`. A parentless orphan branch keeps
  history at one commit and isolates live writes completely from `main`.
- *Bundling all ledgers into a single SQLite file* would force the browser to
  download unrelated tables on every query and introduce a second query path
  alongside DuckDB-Wasm's native Parquet reader. Per-ledger daily Parquet files
  reuse the exact `read_parquet(..., union_by_name = true)` view pipeline and
  preflight byte/file caps already used for compacted data.
- *Reading raw writer files directly from `state/raw/` in the browser* would
  expose unsettled per-shard duplicates, require directory listing or a raw
  file manifest that grows with shard count, and exceed preflight file caps.
- *Querying the GitHub Trees or Contents API at runtime* adds an unauthenticated
  rate-limited API dependency and widens CSP unnecessarily; a validated
  `state/live/index.json` manifest fetched over the existing static raw host keeps
  reads deterministic, schema-checked, and cache-bustable by SHA-256 prefix.

**Store live snapshots under `state/live/` on the orphan branch.**
Placing live snapshots at `state/live/<prefix>/<YYYY>/<MM>/<DD>.parquet` beside
`state/live/index.json` mirrors `main`'s tier-first `state/raw/` and
`state/compact/` layout while keeping `ledger.live_base_url` pointed at the
branch root (matching `ledger.archive_base_url`). Because each publish writes
a single parentless tree, moving from a legacy root-level layout requires no
one-time migration: the next run detects `state/live/index.json` absent on the
remote tip and replaces the branch cleanly, while any reader requesting the new
path before that run receives HTTP `404` and degrades cleanly to compact-only.

**Separate architecture page from `ledger-compaction.md`.**
Permanent compaction and ephemeral intraday live-tail publishing have separate
writers, separate branches, separate retention rules, and answer distinct
operational questions, so live telemetry owns its own page rather than
expanding [ledger-compaction.md](ledger-compaction.md).

## See also

- [How the query door answers a written question](how-the-query-door-answers-a-written-question.md) - compact and live overlay selection, preflight caps, and view assembly.
- [What the Data explorer keeps and shares](data-explorer-state.md) - session lifecycle, Refresh behavior, and provisional UI notes.
- [Ledger compaction](ledger-compaction.md) - permanent daily, monthly, and yearly compaction on `main`.
- [GitHub Actions workflows](../../reference/github-actions.md) - `Live telemetry` triggers and permissions.
- [Contract schemas](../contracts/schemas.md) - persisted payload contracts and frontend binding tests.
