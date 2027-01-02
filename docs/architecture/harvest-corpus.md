# Maintaining the rolling article corpus

**Last Updated**: 2027-01-02

How does the TypeScript harvester maintain a bounded, changing collection of
clean article bodies, and why is that work separate from digest publication and
model evaluation?

## What the harvester owns

The harvester owns one committed collection of article bodies at the configured
`dataset_root`, currently `corpus/harvested-articles/`. It decides which clean
articles enter that collection, which residents may leave, which named JSONL
files change, and which harvest receipt describes the result.

It does not summarize articles, evaluate summaries, choose the digest's final
stories, or keep a benchmark fixed for a model. Its output is deliberately
unstable: better or fresher material may replace an existing article. A consumer
that needs a reproducible input owns its own immutable copy.

The publication path reads sanitized articles from the Feed Planner's current
attempt. Manual imports are an operator path through the same validation,
selection and publication machinery. Neither path fetches article text from the
open web; that work belongs to the Feed Planner's extraction stage.

## One harvest

```mermaid
flowchart TD
  PLANNER["Feed Planner<br/>selected-articles.json"]
  IMPORT["Manual JSONL import<br/>force_add may be set"]
  CURRENT["Current corpus on main<br/>named JSONL slots"]
  CONFIG["Committed Corpus settings"]
  API["Corpus listener<br/>one admitted operation"]
  READ["Validate current rows<br/>and intake evidence"]
  SELECT["Deduplicate, score and<br/>choose replacements"]
  PACK["Rewrite only affected<br/>JSONL slots"]
  VERIFY["Stage corpus files<br/>and Parquet receipt"]
  COMMIT["Exact-base Git commit"]
  CORPUS["Committed corpus"]
  LEDGER["harvest-corpus-runs"]
  OPS["Operations panel"]

  PLANNER --> API
  IMPORT --> API
  CURRENT --> API
  CONFIG --> API
  API --> READ --> SELECT --> PACK --> VERIFY --> COMMIT
  COMMIT --> CORPUS
  COMMIT --> LEDGER
  LEDGER --> OPS

  classDef producer fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef work fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a;
  classDef kept fill:#f0fdf4,stroke:#166534,stroke-width:1.5px,color:#14532d;
  classDef observed fill:#faf5ff,stroke:#7e22ce,stroke-width:1.5px,color:#581c87;

  class PLANNER,IMPORT,CURRENT,CONFIG producer;
  class API,READ,SELECT,PACK,VERIFY,COMMIT work;
  class CORPUS,LEDGER kept;
  class OPS observed;
```

Scheduled Content refresh starts this work from the planner artifact before
model Work or digest assembly. The `harvest-corpus` job may be late, stop, or
fail without delaying the digest it does not belong to. The listener accepts
one work request per process. A publishing invocation has a private lease and
one trusted startup packet; callers cannot choose the destination, writer,
run identity, policy or committed path through the request body.

## Intake paths

The production path reads the planner's selected article artifact and checks
that its run, attempt, UTC digest day and producer revision match the trusted
startup packet. The planner has already fetched, extracted and sanitized the
text. The harvester reads only the bounded article cohort and existing corpus;
it does not reopen worker archives or call a model.

The scratch-only preview path accepts saved Worker Article files for API
testing. It validates each Article contract and opens no sibling summary, eval
or visual file. The manual import path accepts one named JSONL file under
`backend/var/`. It cleans the text, keeps optional URL and capture facts when
valid, and does not fetch a source address. An imported address key is not
trusted identity unless the original canonical URL is present and validated.

All paths emit counts for observed, eligible, rejected and failed input. A bad
record does not discard a valid sibling. Unknown provenance or an oversized
aggregate refuses the operation instead of reporting a falsely complete empty
batch.

## Selection and replacement

The collection is a quality-led reservoir with one floor per article length,
not a quota. The harvester first fills vacancies with qualifying arrivals. At
the configured capacity it may replace a resident only when the run has
replacement room, and when the candidate improves its removal decision or
fills a short length floor. A weak batch may add nothing; the code does not
fill space merely because the ceiling exists.

Replacement room accrues with elapsed UTC time at
`capacity_rows / residence_days` per day. It keeps only a bounded one-day burst,
so a quiet period can carry limited room but cannot create an unlimited backlog.
An article leaves only when another replaces it, or as an exact copy of
another. `headroom_rows` is 0, so age alone removes nothing and old residents
can outlast the target. Above 0, up to that many places may be left empty once
old residents pass the grace window.

The retention score is deliberately small:

- the planner's measured substance score, if present;
- otherwise the saved share of substantive prose for older rows;
- zero for unscored manual or Worker input;
- a time deduction based on `residence_days`;
- a publisher deduction based on current crowding.

The lower score loses. The planner's own score is persisted with new rows, but
old rows are not backfilled by inference. Manual imports cannot supply a score.
Equal final scores keep the earliest retained input order, so results do not
depend on JavaScript set iteration.

Each run ranks original residents once within each publisher and length
bucket. It then compares the weakest remaining article of each group whose
bucket may give one up, rather than rescanning every resident for every
replacement. A replacement only invalidates the affected publisher's cached
choices.

Duplicate checks are separate from quality:

- a held canonical URL prevents an unchanged copy from entering;
- normalized complete-text equality removes exact copies;
- overlapping phrases from bounded opening and closing probes identify obvious
  copied text;
- independent reporting on the same event can remain when its text is
  materially different.

A newer body for the same address may replace its old body when the normal
quality rule permits. `force_add` is manual-only and bypasses the quality floor
and replacement credit. It still validates schema, cleans text, rejects
duplicates, and cannot exceed capacity or byte limits or take a length bucket
below its floor. Force does not pin the article.

### Short, medium and long articles

`length_band_words` splits articles into three length buckets by the words of
their stored text, counted as item health counts source words: short up to 500,
medium 501 to 1,000, long over 1,000. Each bucket keeps at least
`length_band_floor_share` of capacity, 0.2, which is 1,000 of 5,000 places.

- The batch takes one planner-selected article from each bucket in turn, in the
  planner's order, until the inspection bound is full.
- A candidate whose bucket is below its floor is considered before the others.
  At capacity it replaces the weakest article of a bucket above its floor, even
  one that scores higher.
- A bucket at or below its floor loses an article only to another of its own.
  That holds for forced imports, newer bodies of a held address and headroom
  removal. Exact copies are still cleared.
- Above the floors, the score decides.

A floor empties no places by itself; a short bucket fills as replacement room
allows. Without `length_band_words` there are no buckets or floors: the batch
is the first selected articles and only the score decides.

## Storage

The corpus is one bounded read input made of named files:

- `active/part-1.jsonl` through the configured `part_slots`;
- `active/rotation.json` for elapsed-time replacement credit;
- `squash-main-history.meta.json` for the Gardener's separate history cadence.

Each JSONL line is one validated article row. New rows carry the planner score,
publisher ID, capture time, admission time, truncation state and sanitized text.
Older 2026-12-30 rows remain readable through their `substance_share` field.
The old `corpus.meta.json` and checksum-named parts are accepted only for
cutover; the first changed harvest writes named slots and deletes the old
manifest-listed files in the same transaction.

Part numbers are storage slots, not dates or generations. A retained article
stays in its slot. New articles use a slot below its soft row target and size
limit, or the first slot that still fits. Repacking writes only affected slots.
This avoids the two extremes:

- one large file would rewrite the whole corpus for every swap;
- a file per article would make every run open and publish thousands of
  independent paths.

The reader opens only the configured names. It checks row schema, duplicate
identity, row count and byte limits; it does not require a checksum stored in
article data. Git's object identity and the exact-base transaction still prove
which blobs the publication used.

## Publication and receipts

Scratch preparation never changes committed corpus files. The publication
route reads an exact `main` revision, prepares changed slots beside a
`harvest-corpus-runs` receipt, and submits them as one permitted Git batch.

An `applied` receipt is written only for a confirmed commit that contains the
matching corpus and receipt files. A moved `main` is retried only when the
corpus base still matches. A competing corpus edit returns `corpus_changed`
without applying the stale candidate; a receipt already present for the same
attempt returns `unchanged`.

Each receipt also records how old the held articles are after the run, in days
since each joined: the youngest, the 25th percentile, the median, the 75th
percentile and the oldest. A run that cannot read the corpus records none, and
receipts written before ages were recorded read them as empty. The harvester
computes them because the console reads receipts, never article files.

This keeps article storage mutable while keeping each committed write
verifiable. Operations reads the scalar receipt, and Gardener compacts receipts
as Parquet. The receipt remains Snappy-compressed when raw and Zstandard-compressed
when packed; article JSONL files are not model output or a ledger.

## Limits and failure behavior

The configured corpus ceiling is 5,000 articles. The normal inspection batch
is 100 articles, the per-part limit is 32 MiB, and the whole corpus's configured
read and write limit is 256 MiB. A weak day can produce no change, and a
qualified change can be partial when the request lowers the inspection bound.

Missing visual, source, model or digest evidence is outside the harvester's
selection boundary. The scheduled corpus job is optional to Content refresh,
so a failed corpus operation does not roll back or delay publication of the
digest. A refused corpus write leaves the existing collection intact.

## Design rationale

The corpus keeps fresh text without making freshness a quota. A fixed
month-opening window made a new collection fill itself and then stop accepting
eligible same-month articles. Elapsed replacement credit removes that cliff:
qualified articles can rotate as they arrive, while weak supply leaves the
corpus as it is. Removing an old article with nothing better to take its place
would only shrink the training text, so headroom is 0.

Score alone favours long articles, so short ones rarely stay and anything
sampled from the corpus would miss them. A floor per length keeps every length
in the collection while the score still decides everything above it.

Quality and storage are separate decisions. The planner supplies one measured
substance score; the harvester adds retention-specific facts such as age and
publisher crowding. The repository stores bodies, not downstream summary
benchmarks, so changing a model or evaluation process does not change the
harvester's contract.

Named slots are a bounded storage mechanism, not an archive or index. The
harvester knows the configured slot names before opening any directory, and it
can preserve unchanged parts. The exact-base Git batch is the concurrency
control; schema and byte-limit validation are the file controls. Neither rule
pins article membership.

## See also

- [Harvest corpus API](../reference/harvest-corpus-api.md) - exact routes,
  request fields, import commands, resource bounds and outcomes.
- [Pipeline loop](../concepts/pipeline-loop.md) - where the independent
  `harvest-corpus` job sits beside Plan and Work.
- [Publication](publishing/committing.md) - how exact-base Git delivery is
  verified and retried.
- [Corpus schema authority](contracts/schemas.md) - the native row and
  retained-format contracts.
- [Harvest receipts](contracts/state-ledgers.md) - what the Parquet attempt
  ledger proves and what remains unknown.
- [Adaptive pruning](../concepts/adaptive-pruning.md) - what stays, rotates or
  is compacted.
