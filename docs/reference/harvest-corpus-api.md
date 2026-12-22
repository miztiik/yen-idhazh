# Harvest corpus API

**Last Updated**: 2026-12-08

How one native operation prepares a bounded collection of saved cleaned
articles without writing the active corpus or making the digest depend on it.
The service is build-time operator tooling. It does not serve article bodies
to the published site.

## Current availability

The scheduled and manual **Content refresh** commands prepare an optional
corpus update before starting the Publisher. The native caller acquires
current-attempt Article copies and pins the manifest and its named parts
from fetched `main` in private scratch. It calls the existing listener once
and writes the handoff only when the returned result matches the saved seal.
Any refusal leaves mandatory assembly and its separate worker download
unchanged. Assembly recovery does not harvest.

`dataset_root` names one lower-case folder directly under `corpus/`. The
current collection is `corpus/harvested-articles/` on `main`: `corpus.meta.json`
and its named `active/` parts. The separate `corpus-squash.meta.json` records the
[Gardener history job's](../architecture/publishing/idhazh-gardener.md) last
cleanup, not the last harvest. The API writes only to private scratch under
`backend/var`; requests cannot choose the committed destination. There is no
manual purge route.

The [digest publisher](../architecture/publishing/committing.md) verifies the
sealed output against each proposed parent and lands an applied update with
its receipt. To verify an update, look for `status: applied` in
[`harvest-corpus-runs`](../architecture/contracts/state-ledgers.md#what-each-ledger-answers)
for the matching run ID and attempt. Neither a green digest nor a private
`prepared` result proves the corpus changed.

Table A - Native operations

| Id | Method | Path | Meaning |
| --- | --- | --- | --- |
| A1 | POST | `/api/2026-12-06/prepare-corpus-update` | Select articles and prepare one update from startup-owned inputs; strict JSON `{max_items?}`. |
| A2 | POST | `/api/2026-12-06/harvest-corpus` | Compatibility alias for A1, with the same inputs, result and single admission. |
| A3 | GET | `/api/2026-12-06/get-corpus-health` | Read process availability, admission state and effective settings without harvesting. |
| A4 | GET | `/api/2026-12-06/get-corpus-schema` | Read generated native request and terminal-seal schemas. |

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
`snapshot_root` names a corpus directory holding `corpus.meta.json` and any
manifest-listed `active/<sha256>.jsonl` parts. For an empty baseline, use the
current generated `ArticleCorpusSnapshot` schema with zero rows, empty parts
and evictions, zero opening rows, and null month and policy fields.

From the repository root, with a trusted startup packet already saved:

```powershell
bun services\harvest-corpus\src\run-corpus-task.ts --startup backend/var/corpus-startup.json
```

`--max-items` can lower, never raise, the configured inspection bound.
`--log-level DEBUG|INFO|WARNING|ERROR` and `--quiet` filter native diagnostics,
not the terminal seal or JSON result. Shared lifecycle evidence remains
available. The CLI supervises the real child, verifies its private and uncached
HTTP identities and native health, calls `prepare-corpus-update` once, and awaits cleanup.
An ambiguous response is reconciled from the same invocation's seal; it is
never resubmitted. Typed refusal, interruption or missing terminal evidence
returns a nonzero exit code.

Listener settings live only in [hono-server.json](../../config/hono-server.json),
with the `corpus` group on `127.0.0.1:8792`.
[Shared hosting](serve-pipeline-apis.md) owns readiness and child shutdown.

## Input and eligibility

New candidates come only from the current digest attempt's saved worker Article
files. The API does not open publisher pages or read plans, summaries or scores.
Separate optional acquisition downloads each proven current-attempt worker
archive through the same bounded authenticated transport and ZIP reader as
native digest intake. It extracts only name-checked Article members.
Its platform requests and private staging share the configured
`operation_timeout_ms` bound. The private handoff names the current Publisher
writer, and only that job attempt can admit the sealed update. Retained
recovery does not take corpus updates. Corpus input is separated from
mandatory assembly inputs: only artifacts matching the run and revision and
created within the matching current-attempt work job's execution window enter
the private Article cohort. Earlier-attempt artifacts can still serve assembly,
but never harvesting. Missing or ambiguous provenance is a typed refusal.
Date-only Article filenames do not independently prove run provenance; the API
binds the caller's exact root and rejects foreign directory layouts, not a
foreign file disguised as a valid current Article.
The supported download is flat, with `<item_id>.article.json` filenames.
The API inspects the bounded batch in filename order. Missing input reports
`no_input`; invalid provenance refuses rather than reporting an assessed empty batch.

Each saved Article is validated before its canonical-address SHA-256 is
recomputed. Successful extractions with nonblank sanitized text and no recorded
extraction defect count as eligible after deduplication by address. A corrupt,
failed, defective or duplicate Article does not stop valid siblings. Truncated
text is eligible; the stored text and truncation flag do not change.

Skip addresses already held or removed in the current UTC month before
selecting. Resolve the saved feed ID to its publisher in the committed source
catalog. Feeds from the same publisher share the run's cap. Articles without
a known publisher or a positive saved word count are not selected.

Find the median saved word count for each publisher, then the median of those
numbers. The default length range is half to one and a half times that center.
The inner half of the range is medium; the rest is short or long. For a center
of 800 words, 400 to 1,200 are allowed and 600 to 1,000 are medium.
In the configured order, take the earliest UTC capture in each band, breaking
ties by address key. The default order is medium, short, medium, long, with at
most one article per publisher. Skip bands with nothing left to pick, and stop
when no further pick fits or there is no room. A later run can use unspent
room with its own batch; skipped articles are not queued. Feed, publisher and
word count are only used to choose articles, not stored.

## Rolling policy and formats

Pydantic owns the persisted row, snapshot and seal shapes in
`backend/idhazh/contracts/article_corpus.py`. Native Zod copies are checked by
`backend/tests/contracts/test_corpus_typescript_bindings.py`; the service does
not start Python. These formats accept only their current dated version.

Each row contains only `version`, `url_key`, `captured_at` (UTC, from the saved
Article's `fetched_at`), `text` and `truncated`. Exact UTF-8 JSON Lines bytes,
with LF terminators, determine a part's SHA-256 filename. The reader verifies
every manifest-listed hash, byte count, row count and key before preparation.
It never scans the active corpus tree.

Fill vacancies first. At capacity, replace only the oldest remaining articles
from the month's opening window, within the saved monthly allowance.
Growth spends no replacement allowance. Held keys keep their bytes and age;
an evicted key cannot return during that UTC month.
The first actual change in a new month captures the current capacity and
refresh policy; unused allowance does not carry forward. An unchanged batch
keeps the old checkpoint without relabeling its month. Lowering configured
capacity below retained rows refuses instead of silently trimming.

Intact parts remain unchanged. Only an affected oldest prefix is trimmed.
New articles are appended in UTC capture order, then address-key order,
regardless of the order they were picked. Scratch contains only changed parts,
the proposed manifest, and `seal.json`, written last. The seal binds the
original run, attempt, revision, digest day, UTC observation and baseline
manifest digest, plus exact content-addressed writes and deletions.
No active data is changed, including after an over-budget preparation.

## Bounds and outcomes

Dedicated settings live in
[harvest-corpus.json](../../config/corpus-harvester/harvest-corpus.json).
Defaults are safety proposals, not measured runner requirements.

To change the directory, let existing digest and history jobs finish first.
Move the manifest, its named parts and the history checkpoint unchanged in
the same commit as the setting. Do not initialize a fresh collection or reset
the cleanup date. The new readers require the files at the configured location.

Table B - Dedicated bounds

| Id | Setting | Default and consequence |
| --- | --- | --- |
| B1 | `capacity_rows`, `monthly_refresh_percent` | 5,000 articles, 10% monthly replacement; opening allowance is 500 replacements, not a guarantee of fresh supply. |
| B2 | `max_items_per_run` | 100 inspected files; a request may lower this bound. |
| B3 | `max_request_bytes`, `body_read_timeout_ms` | 4 KiB and 5,000 ms; excessive or unfinished bodies refuse before admission. |
| B4 | `max_article_bytes`, `max_input_bytes` | 16 MiB per Article and 128 MiB per assessed input group; excessive individual records are rejected, excessive groups refuse. |
| B5 | `max_part_bytes`, `max_snapshot_bytes` | 32 MiB per part and 256 MiB including manifest; excessive proposed stores refuse before writes. |
| B6 | `operation_timeout_ms` | 45,000 ms; timeout produces refusal evidence when the process remains able to seal it. |
| B7 | `logging.level`, `logging.max_event_bytes` | INFO and 8 KiB; diagnostics contain scalar observations, never article text, addresses, paths or exception messages. |
| B8 | `selection.max_per_publisher`, `selection.length_spread_percent`, `selection.length_order` | One article per publisher per run, 50% below and above the center, and medium/short/medium/long turns. Omitted controls use these defaults. |

No-change results distinguish no files, no eligible articles, and an
`unchanged` batch in which clean articles are already held or were skipped.
Exhausted opening rows and exhausted monthly allowance stay separate.
`eligible_articles` counts clean, distinct input before selection.
Failure reasons are closed codes. Unverified counts remain null rather than
assumed zero. Trace-linked CloudEvents carry the same observation as the seal.
Missing terminal evidence is not a success, failure observation or public row.

## Design rationale

Collecting cleaned bodies separately from generated answers and scores keeps
harvesting independent of training and evaluation. Fresh current-run input
avoids historical replay and recovery coupling. Content-addressed parts bound
individual Git objects while retaining unaffected bytes. Scratch preparation
separates a verified candidate from a future publisher's decision to land it.
Giving each publisher one vote on the center prevents a high-volume feed from
setting the length range. The per-run cap spreads additions without tracking
publisher shares across the stored collection or forcing a run to fill its room.

## See also

- [Corpus run receipts](../architecture/contracts/state-ledgers.md) - what publication records.
- [Publication](../architecture/publishing/committing.md) - how verified updates land.
