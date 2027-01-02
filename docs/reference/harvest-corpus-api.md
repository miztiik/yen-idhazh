# Harvest corpus API

**Last Updated**: 2027-01-02

What exact operations, request controls, import commands and terminal outcomes
does the native Corpus service expose? The service is build-time operator
tooling and does not serve article bodies to the published site.
The [architecture page](../architecture/harvest-corpus.md) owns the selection,
rotation, storage and publication design.

## Current availability

The scheduled and manual **Content refresh** commands run the optional
`harvest-corpus` job from the current planner text artifact. This job does not
wait for model Work or assembly. Digest publication and assembly recovery do
not harvest.

`dataset_root` names one lower-case folder directly under `corpus/`. The
current collection is `corpus/harvested-articles/` on `main`: ordinary
`active/part-<slot>.jsonl` files and `active/rotation.json`. The separate
`squash-main-history.meta.json` records the
[Gardener history job's](../architecture/publishing/idhazh-gardener.md) last
cleanup, not the last harvest. The preparation route writes only to private
scratch under `backend/var`; requests cannot choose the committed destination.
There is no manual purge route.

The Corpus API uses the [shared exact-base writer](../architecture/publishing/committing.md).
An intervening corpus change refuses the old draft instead of overwriting it.
To verify an update, look for `status: applied` in
[`harvest-corpus-runs`](../architecture/contracts/state-ledgers.md#what-each-ledger-answers)
for the matching run ID and attempt. Neither a green digest nor a private
`prepared` result proves the corpus changed.

Table A - Native operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| A1 | POST | `/api/2026-12-06/prepare-corpus-update` | Select articles and prepare one update from startup-owned inputs; strict JSON `{max_items?, force_add?}`. |
| A2 | POST | `/api/2026-12-06/harvest-corpus` | Compatibility alias for A1, with the same inputs, result and single admission. |
| A3 | GET | `/api/2026-12-06/get-corpus-health` | Read process availability, admission state and effective settings without harvesting. |
| A4 | GET | `/api/2026-12-06/get-corpus-schema` | Read generated native request and terminal-seal schemas. |
| A5 | POST | `/api/2026-12-06/harvest-and-publish-corpus` | Prepare and publish to `main` in the leased job-local listener; same request as A1. |

Unknown or trailing-slash routes return 404; wrong methods return 405 and
`Allow`. A valid work request consumes the listener's single admission even
when the operation refuses. Another work request returns 409. Invalid requests
do not consume admission. The API never accepts a URL, path, revision, run
identity, writer identity, input cohort or selection policy from a work request.

## Trusted startup and CLI

The trusted private startup packet captures shared `server`, `run`,
`directory`, `group: "corpus"` and a fresh `nonce`. Its `harvest` object names
`run_id`, `attempt`, `git_sha`, `digest_date`, `trigger` (`scheduled` or
`manual`), nullable `input_root`, `snapshot_root` and `scratch_root`.
The run and attempt must agree with the shared packet. Paths are checkout-
relative POSIX strings without traversal or symbolic links.

Scratch must be a fresh directory beneath `backend/var`, disjoint from
the baseline and downloads. Existing scratch is refused rather than overwritten.
`snapshot_root` names a corpus directory for preview. A fresh preview with no
parts is empty. Publication always reads the current files from `main`.

From the repository root, with a trusted startup packet already saved:

```powershell
bun services\harvest-corpus\src\run-corpus-task.ts --startup backend/var/corpus-startup.json
```

`--max-items` can lower, never raise, the configured inspection bound.
`--log-level DEBUG|INFO|WARNING|ERROR` and `--quiet` filter native diagnostics,
not the terminal seal or JSON result. Shared lifecycle evidence remains
available. The CLI supervises the real child, verifies its private and uncached
HTTP identities and native health, calls the selected operation once, and awaits cleanup.
An ambiguous response is reconciled from the same invocation's terminal result; it is
never resubmitted. Typed refusal, interruption or missing terminal evidence
returns a nonzero exit code.

Listener settings live only in [hono-server.json](../../config/hono-server.json),
with the `corpus` group on `127.0.0.1:8792`.
[Shared hosting](serve-pipeline-apis.md) owns readiness and child shutdown.

## Import an existing JSONL file

Put one file under `backend/var/` containing data you may retain on `main`.
Each nonempty `text` is cleaned on intake. `canonical_url`, `captured_at`
(UTC), and `truncated` are optional; absent facts stay unknown. An imported
`url_key` is not identity evidence. Extra fields from a similar export are
ignored, and no source URL is fetched.

```powershell
bun services\harvest-corpus\src\run-corpus-task.ts --import-file backend/var/your-articles.jsonl --force-add --permit-push
```

Omit `--permit-push` for a scratch preview against the current checkout.
Publishing an import requires a checkout whose code has landed on `main`.
Omit `--force-add` to apply ordinary quality and pacing. Only a manual
JSONL import may set `force_add`. It bypasses the quality floor and rotation
budget for that invocation, not the row or byte ceilings, the length floors,
cleaning, schema, or deduplication. At capacity it replaces a resident rather than growing
the corpus. An imported article can be replaced normally on a later run.
A refused line does not stop valid siblings; if more rows exist after
the inspection bound, coverage reports `partial` rather than claiming the whole file.

## Input and eligibility

Scheduled publication accepts the current planner attempt's
`selected-articles.json`, matched to the run, attempt, digest day and producer
revision. The scratch preview accepts a flat directory of
`<item_id>.article.json` files. The manual route accepts one named JSONL input.

The request never selects a cohort or selection policy. The article-admission,
deduplication and replacement rules live in
[Maintaining the rolling article corpus](../architecture/harvest-corpus.md#selection-and-replacement).
`no_input` means the selected mode had no supported input. A foreign execution
or layout is refused, not reported as an assessed empty batch.

## Storage and compatibility

`packages/common-contracts/src/schemas/rolling-corpus-row.schema.ts` declares
the JSONL row shape, so a reader outside the harvester needs none of its code.
It accepts the current scored row and the earlier named-slot row in the same
file. The native reader accepts the older manifest and its named parts for
cutover. The storage layout, slot packing and migration sequence are in
[Maintaining the rolling article corpus](../architecture/harvest-corpus.md#storage).

## Bounds and outcomes

Dedicated settings live in
[harvest-corpus.json](../../config/corpus-harvester/harvest-corpus.json).
Defaults are safety proposals, not measured runner requirements.

To change the directory, let existing harvest and history jobs finish first.
Move the current corpus files and the history checkpoint unchanged in
the same commit as the setting. Do not initialize a fresh collection or reset
the cleanup date. The new readers require the files at the configured location.

Table B - Dedicated bounds

| Id | Setting | Default and consequence |
| --- | --- | --- |
| B1 | `capacity_rows` | 5,000 held articles maximum; a quiet run need not fill capacity. |
| B2 | `max_items_per_run` | 100 inspected files; a request may lower this bound. From a planner selection, the batch takes one article of each length bucket in turn. |
| B3 | `max_request_bytes`, `body_read_timeout_ms` | 4 KiB and 5,000 ms; excessive or unfinished bodies refuse before admission. |
| B4 | `max_article_bytes`, `max_input_bytes` | 16 MiB per Article and 128 MiB per assessed input group; excessive individual records are rejected, excessive groups refuse. |
| B5 | `max_part_bytes`, `max_snapshot_bytes` | 32 MiB per part and 256 MiB for the store; over-budget proposals refuse before writes. |
| B6 | `operation_timeout_ms` | 45,000 ms; timeout produces refusal evidence when the process remains able to seal it. |
| B7 | `logging.level`, `logging.max_event_bytes` | INFO and 8 KiB; diagnostics contain scalar observations, never article text, addresses, paths or exception messages. |
| B8 | `rotation` | The residence target is 30 days. Age alone removes nothing: `headroom_rows` is 0, so the 7 days of grace apply only if it is raised. 32 named slots bound the file read. The quality floor is 100 substantive words. Copying needs 90% overlap of five-word phrases in probes of 120 words from each end. |
| B9 | `length_band_words`, `length_band_floor_share` | 500 and 1,000 words split short, medium and long [length buckets](../architecture/harvest-corpus.md#short-medium-and-long-articles); each keeps at least 0.2 of capacity. The share cannot exceed a third. Without the edges there are no floors. |

No-change results distinguish no files, no eligible articles, and an
`unchanged` batch in which clean articles are already held or were skipped.
Old receipts keep their original monthly fields; new receipts leave them null.
`eligible_articles` counts clean, distinct input before selection.
Failure reasons are closed codes. Unverified counts remain null rather than
assumed zero. Trace-linked CloudEvents carry the same observation as the seal.
Missing terminal evidence is not a success, failure observation or public row.

## See also

- [Corpus architecture](../architecture/harvest-corpus.md) - ownership,
  data flow, selection, storage, publication and design reasons.
- [Corpus run receipts](../architecture/contracts/state-ledgers.md) - what publication records.
- [Publication](../architecture/publishing/committing.md) - how verified updates land.
