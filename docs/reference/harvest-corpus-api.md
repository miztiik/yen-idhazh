# Harvest corpus API

**Last Updated**: 2026-12-31

How one native operation prepares a bounded collection of saved cleaned
articles without writing the active corpus or making the digest depend on it.
The service is build-time operator tooling. It does not serve article bodies
to the published site.

## Current availability

The scheduled and manual **Content refresh** commands run the optional
`harvest-corpus` job from the current planner text artifact. This job does
not wait for model Work or assembly. The TypeScript Corpus listener reads
the named corpus files from fetched `main`, prepares in private scratch,
and writes the change and its receipt together. Digest publication and
assembly recovery do not harvest.

`dataset_root` names one lower-case folder directly under `corpus/`. The
current collection is `corpus/harvested-articles/` on `main`: ordinary
`active/part-<slot>.jsonl` files and `active/rotation.json`. The separate
`squash-main-history.meta.json` records the
[Gardener history job's](../architecture/publishing/idhazh-gardener.md) last
cleanup, not the last harvest. The preparation route writes only to private
scratch under `backend/var`; requests cannot choose the committed destination. There is no
manual purge route.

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
budget for that invocation, not the row or byte ceilings, cleaning, schema,
or deduplication. At capacity it replaces a resident rather than growing
the corpus. An imported article can be replaced normally on a later run.
A refused line does not stop valid siblings; if more rows exist after
the inspection bound, coverage reports `partial` rather than claiming the whole file.

## Input and eligibility

Scheduled publication reads only the current planner attempt's
`selected-articles.json`, matched to the run, attempt, digest day and
producer revision. It does not open publisher pages, Work archives or summaries.
The scratch preview can still read a named directory of saved worker Article files.
Preview's legacy download is flat, with `<item_id>.article.json` filenames.
The preview inspects those in filename order; publication inspects the planner
selection in its saved order. Missing preview input reports `no_input`;
a foreign execution is refused rather than reported as an assessed empty batch.

Each saved Article is validated before its canonical-address SHA-256 is
recomputed. Successful extractions with nonblank sanitized text and no recorded
extraction defect count as eligible after deduplication by address. A corrupt,
failed, defective or duplicate Article does not stop valid siblings. Truncated
text is eligible; the stored text and truncation flag do not change.

Reject unchanged URLs and normalized-text duplicates. Strong phrase overlap at
the beginning and end detects obvious copies, not independent reporting on the same
event. A later changed body for the same address can replace its old body.
The planner's substantive word count supplies the quality floor; its
substance score orders the passing candidates without using digest rank.
The corpus stores that same score and uses it when comparing new and held
articles for replacement, separately from age and publisher crowding.
Manual imports and saved Worker articles lack planner evidence and keep a
null score; the API does not accept a score supplied by an import.
Similarly scored candidates favor a less represented publisher in the
current corpus. Untimed or unattributed rows do not invent missing facts.

## Rolling policy and formats

`services/harvest-corpus/src/declare-rolling-corpus.ts` declares ordinary
JSONL article rows and the rolling allowance file. New rows record capture
time (nullable), admission time and available selection evidence. The
reader knows the bounded slot names from settings. It validates schema,
identity uniqueness and limits, not a stored checksum. To migrate the
old `corpus.meta.json` collection, the reader takes only the old file names
from the manifest and parses the rows. Their saved capture time is the
best available proxy for admission time. The first actual change moves the
retained rows into plain slots in the same transaction that removes the old files.
Named files can mix scored rows with older rows. Older rows keep using
their saved share of substantive prose, if present, without inventing a
planner score or backfilling the collection.

Qualifying arrivals fill vacancies within the inspection bounds. Replacing
a resident at capacity uses room that accrues with elapsed UTC time at
`capacity_rows / residence_days` per day, holding up to one day's room
(at least one replacement). No month reset or per-run minimum applies.
Freshness, measured substance and publisher crowding guide removal. Old
articles may outlast the target briefly; after grace, bounded removals may
leave headroom without admitting weak material. No-change attempts do not
rewrite the corpus. The Git writer refuses changes prepared before an
intervening edit; this is not a checksum requirement on stored files.
When a run needs an eviction, it ranks the original articles within each
publisher once in memory. It compares only each publisher's weakest
remaining article and rechecks that choice when its count changes or it
loses the chosen article. Equal priorities still remove the earliest
article in the input order.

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
| B2 | `max_items_per_run` | 100 inspected files; a request may lower this bound. |
| B3 | `max_request_bytes`, `body_read_timeout_ms` | 4 KiB and 5,000 ms; excessive or unfinished bodies refuse before admission. |
| B4 | `max_article_bytes`, `max_input_bytes` | 16 MiB per Article and 128 MiB per assessed input group; excessive individual records are rejected, excessive groups refuse. |
| B5 | `max_part_bytes`, `max_snapshot_bytes` | 32 MiB per part and 256 MiB for the store; over-budget proposals refuse before writes. |
| B6 | `operation_timeout_ms` | 45,000 ms; timeout produces refusal evidence when the process remains able to seal it. |
| B7 | `logging.level`, `logging.max_event_bytes` | INFO and 8 KiB; diagnostics contain scalar observations, never article text, addresses, paths or exception messages. |
| B8 | `rotation` | The initial residence target is 30 days plus 7 days of grace, with up to 50 vacancies from aging alone. 32 named slots bound the file read. The quality floor is 100 substantive words. Copying needs 90% overlap of five-word phrases in probes of 120 words from each end. |

No-change results distinguish no files, no eligible articles, and an
`unchanged` batch in which clean articles are already held or were skipped.
Old receipts keep their original monthly fields; new receipts leave them null.
`eligible_articles` counts clean, distinct input before selection.
Failure reasons are closed codes. Unverified counts remain null rather than
assumed zero. Trace-linked CloudEvents carry the same observation as the seal.
Missing terminal evidence is not a success, failure observation or public row.

## Design rationale

Collecting cleaned bodies separately from generated answers and scores keeps
harvesting independent of training and evaluation. Fresh current-run input
avoids historical replay and recovery coupling. Named slots bound the read
without a separate index, and keep unaffected parts untouched. A single
large file would make every replacement rewrite the whole corpus. A monthly
opening allowance stopped a full corpus despite eligible supply; elapsed-time
pacing allows new material without buying freshness at any quality.

## See also

- [Corpus run receipts](../architecture/contracts/state-ledgers.md) - what publication records.
- [Publication](../architecture/publishing/committing.md) - how verified updates land.
