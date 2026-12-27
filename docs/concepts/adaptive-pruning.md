# Adaptive Pruning

**Last Updated**: 2026-12-27

One question, asked of every file this project writes:

> **When this artefact is old, what does a reader lose if it goes?**

The answer picks one policy with the reader's needs in view. **Adaptive** is the load-bearing word:
every artefact answers that question for itself and carries its own age, because an
age that is right for one artefact is wrong for the next. This page says what the
three policy uses are, which one governs a given artefact, and what the register does
not name.

[CLAUDE.md](../../CLAUDE.md) Guardrail #12 sets the read rule. Each read has a
fixed-size input, such as one day or one shard, rather than a growing collection.
A read's **cover** is the input it declares out loud, such as "the last 90 days"
or "only the files this run wrote".
This page asks what a **write** is allowed to keep. A cover makes a shard cheap
to read; a policy is what stops the shards piling up behind it.

**The [Gardener](../architecture/publishing/idhazh-gardener.md) deletes, and the
concept is adaptive pruning.** The declarations in `config/gardener/` say what
each of its tasks deletes; this is the rule they obey.

## The five properties

Every deletion here obeys all five. Each has an address, because a property with
no address is advice.

**1. Age decides, never size.** A size trigger deletes most on the day the reader
has most to read. The byte instruments print and fail rather than delete:
`retention.site_budget_mb` is the alarm, `retention.pages_hard_cap_mb` is the cap
past which the step stops, and neither removes a file. The one artefact bounded by a
count instead of an age is `corpus/`, and it is the exception that shows the
reason - nothing renders it, links to it or serves it, so there is no day on
which evicting from it costs a reader anything.

**2. Nothing goes while a live read can still select it.** A declaration that
would delete what a reader still opens is refused, not obeyed.
`readGardenerDeclarations` in `services/gardener` checks every declaration before
a wake plans or runs a task, and before an operator command acts on one.
A window covers the knob that says how far back a reader opens a ledger,
such as `collect.seen_window_days`. A ledger or series a console read opens keeps
every month file the widest read can touch, counted in month files because a
month is not thirty days. The picture and digest-fragment windows equal
`retention.image_months` at 30 days a month. A ledger published to the Data
explorer keeps at least the widest console window preset.

**3. What replaces it is written before the original goes.** Compaction writes
each compact file into a staging folder, and a pass moves it into place before it
deletes what it replaces (`services/gardener/src/apply-change-set.ts`). The file
is first decoded and compared with its rows (`writeFileAfterCheck` in
`packages/ledger-file-writer`). A planner file (`feed-ingest-plan`) is decoded
from staging by the reader its consumers use and compared with what was written.
Each ledger compaction validates its replacement before removing the source
period; a replacement that cannot be read leaves the original files intact.

**4. A fuse bounds one run.** The picture cleanup's `max_deletes_per_run`, in
`config/gardener/visual-prune.json`, is 200, so a date read wrong cannot eat the
archive in one pass. A scheduled pass also looks only at the newly expired day
and the `lookback` days before it, 8 days at the committed lookback of 7.
Pictures the fuse holds back are taken by the next pass while their day is still
inside those days. An older backlog is drained by hand with `--from` and `--to`
([local runs](../architecture/publishing/idhazh-gardener.md#local-runs)).

**In steady state the fuse is nowhere near the bound.** 25.5 visuals arrive a
published day, so about that many age out a day once a window reaches back that
far, and the heaviest single day on record is 43, against 200 a pass. Narrowing
the window is the move that opens a whole span at once, and a scheduled pass
still sees only its 8 days of it: taking `retention.image_months` from 13 to 6
would leave about 5,400 pictures to drain by hand.

**5. Every pass leaves a row, including the pass that deleted nothing.** The
visual prune files a row under `state/raw/visual-prunes/` on every pass that
walks the tree, and the row carries
`skipped_by_fuse` beside `deleted`. The fuse caps `deleted`, so on its own that
number reads the same on a run that cleared its backlog and on a runaway one.
Only the pair says which, and the day the policy starts working is then visible
in a committed file rather than in a job log nobody kept.

## The three policies

| Policy | The artefact | What goes, what stays | What the reader loses |
| --- | --- | --- | --- |
| **Delete** | a lookup | the shard goes, nothing replaces it | nothing - outside its window it answered no question |
| **Delete** | an asset | the file goes, the story that named it stays | the picture, never the item |
| **Keep** | a record | nothing goes, at any age | nothing |

**A ledger** is append-only within its window, is packed without changing its
rows, and is never edited in place at full grain. That last clause is the narrow
one: a ledger IS corrected, by a later row rather than by a rewrite
([partitions.md](partitions.md#the-freeze-rule)).

**Two verbs across three policy uses, because a lookup and an asset delete for
opposite reasons.** A lookup goes because nothing reads it any more. An asset
goes because every reader downloads it and the item survives without it.

## Which policy governs a given artefact

Three questions, in order. They answer for an artefact nobody has created yet, which
is the only kind of rule worth writing here.

**1. Does a run append to it?** If a run rewrites the whole file instead, there is
no retention question and there never will be: a file rewritten whole cannot
grow. Source a person writes is not this either - it grows at review speed.

**2. What does a reader lose when the oldest entry goes?** This is the question,
and the answers are:

- Nothing, because no read reaches past a window -> **delete**, and the age is
  the read's own cover rather than a number chosen here.
- The fact that something happened -> **keep**. Age is not a reason.

**3. Is it an asset a reader downloads?** Then it deletes on bytes alone,
whatever answer 2 gave, as long as the item that named it survives. This is the
only place where the cost rather than the reader picks the policy, and the Pages
ceiling is why (`CLAUDE.md` Guardrail #2).

**A published copy is not a separate policy.** The site's copy of a ledger is
rebuilt on every site build from the ledger's compact indexes, trimmed to the
widest console window preset (`frontend/scripts/published-ledgers.mjs`), so it
needs no age of its own and never holds a period its source has dropped. The
other direction, a ledger kept shorter than what the site offers, is what
property 2 refuses.

**A build artifact gets no row, and question 1 is why.** A tree a run rewrites
whole cannot grow, so there is no retention question for this page to answer -
the artifact's own storage is bounded by the `retention-days` beside the line
that uploads it, which is not a policy here. `backend/var/review/<date>/` is the
worked example and
`backend/var/evidence/<date>/` is the precedent: both are gitignored, both are
rewritten by their next run, and both reach a person as an artifact with a
retention written beside the `upload-artifact` step in `digest.yml`. Adding
either to the register would teach the next reader that a directory under
`backend/var/` is something this page governs, and none of it is. The register
below reads committed trees, which is what its own verification command says.

Reach for a clock last. Which cover is honest, and why a clock is usually the
wrong one, is governed by
[CLAUDE.md](../../CLAUDE.md) Guardrail #12: every read must have a fixed-size input.

## The register

**An artefact missing from this table has no policy rather than a default one.**
Answer the three questions above where the artefact is created, and add its row in
the same commit.

No test asserts this table, and that is a decision with a reason under
[Design rationale](#design-rationale). What closes the gap instead is one
command, so the difference between what it prints and what this table names is a
line to run rather than an act of memory:

```powershell
git ls-tree --name-only HEAD state/ corpus/ frontend/public/
```

That command prints what is committed today. Some rows below have no committed
instance yet, because the run that writes each has not written one. **A row with
no file is not a mistake; a file with no row is.**

**A compacted ledger in the `state/` table below moves from day files to month
files to year files, and a year file expires 36 calendar months after its year
ends. Item-health rows remain lossless through that chain.** The declarations in
`config/gardener/` govern rather than that sentence, and
[config/retention-ages.md](config/retention-ages.md#every-tree-names-its-own-cleanup-age) is where each number
is set and argued. It is stated once here so that reading a row does not cost a
second page. **`retention.image_months` is 13 and is not one of them** - 14 there
is the count of month files a console read can open, and no read opens a visual
([why 13 and not 14](#why-13-and-why-the-bytes-did-not-choose-it)).

### `state/` - what one run leaves for the next

| Artefact | Policy | Age | Why that policy |
| --- | --- | --- | --- |
| `state/raw/seen/`, `state/compact/seen/` | Delete (lookup) | day files until 45 whole days after their month ends, month files until 93 whole days after their year ends, then a year file that expires 36 calendar months after the year ends: the declaration `config/gardener/compact-seen.json` | no run reads these rows; the Data explorer offers what is saved until the yearly expiry. The gardener loader refuses a compaction that keeps fewer days than `collect.seen_window_days`, which assemble still stages as input |
| `state/raw/feed-health/`, `state/compact/feed-health/` | Delete (lookup) | day files until 45 whole days after their month ends, month files until 93 whole days after their year ends, then a year file that expires 36 calendar months after the year ends: the declaration `config/gardener/compact-feed-health.json` | a per-feed-per-run record, not a total worth keeping. The console band reads the newest 90 recorded days, its widest preset. The gardener loader refuses a compaction that keeps fewer months than the 14 month shards a `console.max_window_days` window (366 days) can touch |
| `state/raw/host-fingerprint/`, `state/compact/host-fingerprint/` | Delete (lookup) | until the yearly expiry of `config/gardener/compact-host-fingerprint.json`, 36 calendar months after a year ends | one job's silicon on one run, so a total over an old month names no machine. Native console read floors remain enforced |
| `state/raw/counterfactual-scores/`, `state/compact/counterfactual-scores/` | Delete (lookup) | day files until 45 whole days after their month ends, month files until 93 whole days after their year ends, then a year file that expires 36 calendar months after the year ends: the declaration `config/gardener/compact-counterfactual-scores.json` | no run reads these rows; the Data explorer offers what is saved until the yearly expiry. The gardener loader refuses a compaction that keeps fewer days than `lens_weights.window_days`, 30 |
| `state/traces/` | Delete (lookup) | 7 days, the window of `config/gardener/traces.json` | a trace is what an operator opens to see one recent run step by step |
| `state/raw/item-health/`, `state/compact/item-health/` | Lossless pack, then delete | day files until 45 whole days after their month ends, month files until 93 whole days after their year ends, then a year file that expires 36 calendar months after its year ends: `config/gardener/compact-item-health.json` | every console rate divides by this census; the loader refuses retention shorter than the widest console read, and compaction preserves every row rather than replacing detail with a summary |
| `state/raw/summary-quality-evals/`, `state/compact/summary-quality-evals/` | Keep | until the yearly expiry of `config/gardener/compact-summary-quality-evals.json`, 36 calendar months after a year ends | the evidence behind every published quality claim, so a monthly figure is computed from the rows when a chart draws it ([evaluation.md](evaluation.md#design-rationale)) |
| `state/raw/visual-design-attempts/`, `state/compact/visual-design-attempts/` | Lossless pack, then delete | until the yearly expiry of `config/gardener/compact-visual-design-attempts.json`, 36 calendar months after a year ends | preserve each actual attempt, including none and refusal, until expiry; no aggregate or permanent summary |
| `state/raw/published/`, `state/compact/published/` | Keep | until the yearly expiry of `config/gardener/compact-published.json`, 36 calendar months after a year ends. The **read** carries the cover, `collect.published_window_days`, committed at 730 days | forgetting an address republishes it as new, so only that expiry may remove history, and the gardener loader refuses a compaction that keeps fewer days than the cover |
| `state/day-metrics/` | Keep | none of its own | about 13 KB a day, measured 2026-09-12 over 23 committed days, and the only place a band count or an extraction census survives item-health row expiry |
| `state/raw/visual-prunes/`, `state/compact/visual-prunes/` | Keep | until the yearly expiry of `config/gardener/compact-visual-prunes.json`, 36 calendar months after a year ends | it is property 5 - the record of what the prune did, including the passes that deleted nothing |
| `state/raw/feed-retirements/`, `state/compact/feed-retirements/` | Keep | until the yearly expiry of `config/gardener/compact-feed-retirements.json`, 36 calendar months after a year ends | a retirement is a fact that something happened, so a whole-history read through the native ledger declaration takes no window; nothing calls it now. The committed ledger holds no row |
| `state/raw/feed-ingest-plan/`, `state/compact/feed-ingest-plan/` | Delete (lookup) | until the yearly expiry of the five `config/gardener/compact-feed-ingest-plan-*.json` declarations, 36 calendar months after a year ends | discovered, selected and rejected articles, feed health state and planner runs: one run's planning detail, which no total replaces |
| `state/raw/run-shards/`, `state/compact/run-shards/` | Delete (lookup) | until the yearly expiry of `config/gardener/compact-run-shards.json`, 36 calendar months after a year ends | only the shard count each run recorded |
| `state/raw/story-grouping/`, `state/compact/story-grouping/` | Delete (lookup) | until the yearly expiry of `config/gardener/compact-story-grouping.json`, 36 calendar months after a year ends | how one grouping pass folded a day's articles |
| `state/raw/story-clusters/`, `state/compact/story-clusters/` | Delete (lookup) | until the yearly expiry of `config/gardener/compact-story-clusters.json`, 36 calendar months after a year ends | cluster evidence assembly reads, so the declaration refuses a hand prune |
| `state/raw/task-performance/`, `state/compact/task-performance/` | Delete (lookup) | until the yearly expiry of `config/gardener/compact-task-performance.json`, 36 calendar months after a year ends | what each pipeline task's run cost and how it ended |
| `state/raw/top-stories/`, `state/compact/top-stories/` | Delete (lookup) | until the yearly expiry of the two `config/gardener/compact-top-stories-*.json` declarations, 36 calendar months after a year ends | what each front page chose and how the selection went |
| `state/raw/topic-metrics/`, `state/compact/topic-metrics/` | Keep | until the yearly expiry of `config/gardener/compact-topic-metrics.json`, 36 calendar months after a year ends | whether topic, event and story-cluster measures moved after a change |
| `state/raw/topic-tree-cases/`, `state/compact/topic-tree-cases/` | Keep | until the yearly expiry of `config/gardener/compact-topic-tree-cases.json`, 36 calendar months after a year ends | the questions the topic tree was judged on, so any setting can be replayed against them |
| `state/raw/topic-tree-verdicts/`, `state/compact/topic-tree-verdicts/` | Keep | until the yearly expiry of `config/gardener/compact-topic-tree-verdicts.json`, 36 calendar months after a year ends | the judge's answers to those questions |
| `state/raw/tree-setting-trials/`, `state/compact/tree-setting-trials/` | Keep | until the yearly expiry of `config/gardener/compact-tree-setting-trials.json`, 36 calendar months after a year ends | which join floors were tried and adopted, and why |
| `state/raw/topic-quality/`, `state/compact/topic-quality/` | Keep | until the yearly expiry of `config/gardener/compact-topic-quality.json`, 36 calendar months after a year ends | the topic measures of runs before `topic-metrics` took over |
| `state/raw/content-similarity-judge/`, `state/compact/content-similarity-judge/` | Keep | until the yearly expiry of the three `config/gardener/compact-content-similarity-judge-*.json` declarations, 36 calendar months after a year ends | the judge's pair verdicts, the thresholds that follow from them and the marked pairs that check them |
| `state/raw/model-guardrails/`, `state/compact/model-guardrails/` | Keep | until the yearly expiry of the two `config/gardener/compact-model-guardrails-*.json` declarations, 36 calendar months after a year ends | the canary runs against the live model and the judge's verdicts on them: evidence behind a safety claim |
| `state/raw/council-run-records/`, `state/compact/council-run-records/` | Keep | until the yearly expiry of `config/gardener/compact-council-run-records.json`, 36 calendar months after a year ends | how each step of a judging run ended and what it cost |
| `state/raw/gardener/`, `state/compact/gardener/` | Keep | until the yearly expiry of `config/gardener/compact-gardener.json`, 36 calendar months after a year ends | what each gardener task saw, took and left, so the record of every other row's deletions |
| `state/raw/harvest-corpus-runs/`, `state/compact/harvest-corpus-runs/` | Keep | until the yearly expiry of `config/gardener/compact-harvest-corpus-runs.json`, 36 calendar months after a year ends | the verified outcome of each harvest attempt |
| `state/raw/live-telemetry-runs/`, `state/compact/live-telemetry-runs/` | Keep | until the yearly expiry of `config/gardener/compact-live-telemetry-runs.json`, 36 calendar months after a year ends | what each live telemetry snapshot packed, skipped and failed |
| `state/raw/pages-publications/`, `state/compact/pages-publications/` | Keep | until the yearly expiry of `config/gardener/compact-pages-publications.json`, 36 calendar months after a year ends | what each site publication run decided, built and deployed |
| `state/digest-fragments/` | Delete (lookup) | 390 days, `config/gardener/digest-fragments.json`; a dry run today, so nothing is removed | each run's own block of a published day; the assembled day under `frontend/public/digest/` is kept for ever |
| `state/raw/traces/pipeline-tests/` | Delete (lookup) | 90 days, `config/gardener/trials.json`; a dry run today, so nothing is removed | step timings of pipeline trial runs |
| `state/raw/pipeline-tests/`, `state/compact/pipeline-tests/` | Delete (lookup) | until the yearly expiry of the `config/gardener/compact-trial-*.json` declarations, 36 calendar months after a year ends | item health, quality scores, visual attempts and machine records of trial runs, kept apart from production ledgers |
| `state/labels.csv` | **Keep, always** | never | the only ground truth here, and the one file in `state/` a person wrote rather than a machine. No committed instance yet |

### `corpus/` - harvested articles and evaluation sets

| Artefact | Policy | Age | Why that policy |
| --- | --- | --- | --- |
| `corpus/reference-dataset-*/`, `corpus/story-dataset-1/`, `corpus/event-pairs-1/`, `corpus/encoder-comparison-1/` | Keep | none | evaluation sets built by hand-run tools; no scheduled run appends to them, so question 1 stops here |
| `<dataset_root>/active/<sha256>.jsonl` | Delete (eviction) | `capacity_rows` and monthly replacement allowance in `config/corpus-harvester/harvest-corpus.json` | clean article parts named by the snapshot, never discovered from the tree |
| `<dataset_root>/corpus.meta.json` | Keep | none | the verified article snapshot and its frozen monthly replacement policy |
| `<dataset_root>/corpus-squash.meta.json` | Keep | none | Gardener's separate UTC history-cleanup checkpoint |

The bytes those rows add to **git history** are a separate problem with a separate
answer, and `CLAUDE.md` section 7 owns it: history is append-only, so bounding the
repository means rewriting it, which is the one force-push exception in this
project and what it costs is stated there. The squash is the gardener's one
`history` task: `config/gardener/corpus-squash.json` declares how many days of
history it keeps and how often it runs, and the `history` job of
`idhazh-gardener.yml` runs it through `services/gardener`
([../architecture/publishing/idhazh-gardener.md](../architecture/publishing/idhazh-gardener.md)).

### `frontend/public/` - what a reader downloads

| Artefact | Policy | Age | Why that policy |
| --- | --- | --- | --- |
| `frontend/public/digest/<Y>/<M>/<D>/digest.json`, `run.json` | **Keep, always** | never | the record that a day happened. The archive is the product, so age is not a reason to remove any of it |
| `frontend/public/digest/<Y>/<M>/<D>/<item id>.<suffix>` | Delete (asset) | `retention.image_months`, **13** | the item survives without its picture, which is what makes a visual the one published thing safe to remove. Not because it is the bigger half - it is not: 491 visuals weighing 6,244,624 bytes against 24,543,254 bytes of day payload in the same tree on 2026-09-13 |
| `frontend/public/publication.json` | Keep | none needed | one inventory of the published files, rewritten whole by the publisher. Question 1 stops here |
| `frontend/public/console/band.json` | Keep | none needed | one file, rewritten whole each run. Question 1 stops here |
| `frontend/public/source-health.json` | Keep | none needed | one file, rewritten whole at every publication. Question 1 stops here |
| `frontend/public/assist/index/` | **No policy** | none | see below |

## What the register found on its first pass

One entry has no policy, and one was closed. They are rows rather than gaps
because that is the whole value of writing the register down.

**`frontend/public/assist/index/` accumulates and nothing bounds it.**
`assist.search_months` looks like an age and is not - it is a read cover, the
number of month shards a search fetches, and a shard outside it is downloaded by
nobody and deleted by nobody. Measured 2026-09-12 on this checkout: 5,090,914
bytes over the two committed months, so about 2.5 MB a month, or roughly 30 MB a
year against the 1 GB Pages ceiling. That is not urgent and it is not nothing.
The three questions answer it - a run appends, and no read reaches past
`assist.search_months` widened by `assist.search_min_days` - so its honest policy
is delete, with an age of its own. Nobody has set one, so the row reads none.

## Design rationale

### Visual attempts retain full records, not permanent summaries

Bounded full-grain storage named `visual-design-attempts` replaces the proposed
visual aggregate. Standard daily/monthly compaction packs the same rows without
loss; it is not the
rejected statistical fold. At expiry the gardener deletes the records and
retains no permanent visual summary. There is no aggregate prerequisite or
custom retry feature.

The former eight-term aggregate contract remains readable for compatibility
and is not registered or written by this production path. It does not set
retention. The [retention reference](config/retention-ages.md)
names how long the records are kept.

### Why 13, and why the bytes did not choose it

`retention.image_months` was `-1` until 2026-09-13 - no age window at all - so
this is the first age this project has put on a published asset rather than a
tightening of one. The window first shipped with `dry_run: true`, so its
candidate list could be reviewed before deletion. Live visual pruning is now on:
`config/gardener/visual-prune.json` has `dry_run: false`, with a 390-day window
and a 200-file ceiling.

Browser drawing does not remove the visual-retention policy: per-item chart
JSON is a visual file too. A live pass with no expired candidates must record
zero deletions, zero files held by the ceiling and zero reclaimed bytes. It is
a valid no-op, not evidence that deletion was exercised.
`services/gardener/test/run-visual-prune.test.ts` separately proves that a live
pass deletes an old visual and preserves day payloads and visuals inside the
window.
Measure any deployed-size change on completed builds with the built-site check
(`tools/check-publication`), never on the source tree. The
production wake on 2026-10-25 found zero expired candidates, so it was a
live no-op with no reclaimed bytes.

**The window is an archive policy and not a cap defence, and the measurement is
what says so.** The recorded 2026-09-13 sample added 324,580 visual bytes per
published day, 10.7 percent of that sample's site growth. At that rate 390 days of
them stand at 120.7 MiB for ever - 11.8 percent of the 1 GiB ceiling - and with
no window at all they would take 3,308 published days, about nine years, to fill
the cap on their own. Recheck these estimates against the current build before
using them; the measurement rules are in
[site-weight.md](../reference/site-weight.md#what-a-published-day-adds-in-rendered-visuals).

**Between 12, 13 and 14 months the byte budget does not choose.** They stand
111.4, 120.7 and 130.0 MiB apart-to-end, so the whole range is 18.6 MiB, 1.8
percent of the cap. One spread on the daily rate carried across the same window
is 47.6 MiB, which is 5.1 months of window - the instrument is five times too
blunt to resolve a two-month difference, so no number here can separate them.
The current 13-month window is policy, not a measured optimum. Its committed
setting is in [`config/gardener/visual-prune.json`](../../config/gardener/visual-prune.json).

**14 was available and was refused, because its reason does not travel.**
Fourteen is the count of month shards a console read can open
([config/retention-ages.md](config/retention-ages.md#why-14-and-not-13)), and no console read opens a visual -
so copying it here would be the number with its reason left behind. There is no
read cover on a visual at all: every published day is kept for ever and a reader
can open any of them, which is why this row's licence comes from the other
clause - the item survives without its picture.

**A month is 30 days to this knob.** The `visual-prune` declaration counts its
window in days, 30 of them a month, so 13 is 390 days and not thirteen
calendar months - 5.7 days short. The error runs in the safe direction: the
window holds slightly less than the table above would suggest, never more. It is
recorded rather than fixed, because changing what a month means moves what every
window selects and that is a decision of its own.

**Re-take the rate when it would change something, not on a date.** The read is
one bounded pass over the dated directories and costs seconds, so the trigger is
a threshold: visuals a day or bytes a visual moving more than one spread, or the
first visual that is not an SVG - 12,716 bytes a visual is an all-SVG figure, and
a raster family would move every row of the arithmetic above at once.

**The concept is called adaptive pruning.** "Intelligent" claims a property that
code reading a date does not have. "Compaction" is this repository's own word for
merging files into fewer - the Gardener's `compaction` tasks merge a ledger's raw
files into day files, day files into month files and month files into year files -
so taking it for deletion by age would be one word for two operations
(`CLAUDE.md` section 0b).

**The register carries no test, and that is a decision rather than an omission.**
Three shapes were available. A walk of `state/`, `corpus/` and
`frontend/public/` compared against this table checks committed data to ask
whether a document is complete, which `CLAUDE.md` Guardrail #12 forbids in a
test - and it would pass while the `Policy` column
went stale, since a name appearing is not a policy still being right. The one
previous guard of that shape here enumerated twelve paths, covered two
collections out of nineteen, and was deleted the day it shipped
([../reference/agent-notes/gates-and-builds.md](../reference/agent-notes/gates-and-builds.md),
2026-09-06). Deriving the table from code moves the list rather than removing it,
and several ledgers build their paths outside the ledger package - `evals/writer.py`,
`telemetry/traces.py` and the Digest Publisher's day-metrics writer each hold their own -
so the generator is a subsystem rather than a row of one plan. What is left is a
named rule with a printed command, which is checked at review.

**Compaction is safe because it validates its replacement before taking the
source.** A period is unpacked only when the new file can be read and compared
with the rows it carries; a failed pass leaves the source period intact. Why a
ledger partitions at all is
[the shard rule](../architecture/contracts/schemas.md#a-ledger-partitions-only-when-its-read-carries-a-window).

**`state/labels.csv` is never deleted at any age**, and neither is a day payload.
A human faithfulness label is the only ground truth this project holds, and the
day payload is the record that a day happened. Both are evidence rather than
measurement, and evidence does not expire.

## Rejected alternatives

- **One global age for every ledger.** It governed `state/item-health/` and nothing
  else, while three other trees had no age at all - so a number that said
  nothing about them was read as if it did. Replaced 2026-09-02 by one knob per
  tree, and a config still spelling the old name is refused by name rather than
  ignored ([config/retention-ages.md](config/retention-ages.md#every-tree-names-its-own-cleanup-age)).
- **Deleting a day payload to defend the Pages ceiling.** Rejected because the
  payload is the archive, not because it is small - and the measurement says it
  is not small. On this checkout, 2026-09-13: 24,543,254 bytes of day payload
  against 6,244,624 bytes of rendered visual, so the text is about four times the
  pictures in the committed tree. What makes the built site the larger problem is
  everything the build adds on top of the payload - 7,027,075 bytes of payload
  tree against a 128,064,853-byte built site on 2026-08-27, eighteen times larger
  - so a visual is deletable because the item survives without it, never because
  it weighs more.
- **Merging the alarm and the cap into one number.** One number can be a warning
  nobody can ignore or a failure that arrives with no notice, never both.
  `retention.site_budget_mb` prints, `retention.pages_hard_cap_mb` stops.

## See also

- [config/retention-ages.md](config/retention-ages.md#every-tree-names-its-own-cleanup-age) - where every age
  in the register is set, and the argument for each number.
- [CLAUDE.md](../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size
  input.
- [partitions.md](partitions.md) - how a ledger is laid out by period.
- [telemetry.md](telemetry.md) and [evaluation.md](evaluation.md) - the
  item-health and eval ledgers, and what each is evidence of.
- [../reference/repository-layout.md](../reference/repository-layout.md) - where
  a directory lives, where this page is what happens to what is in it over time.
- [../reference/pipeline-cost.md](../reference/pipeline-cost.md) - the instrument
  log the site-size figures are quoted from.
- [../architecture/publishing/console-payloads.md](../architecture/publishing/console-payloads.md) -
  the published copies and the windows the console draws over them.
- [../reference/harvest-corpus-api.md](../reference/harvest-corpus-api.md) - the
  clean article window and its monthly replacement policy.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #2 (the Pages ceiling),
  Guardrail #12 (nothing costs more as the repository grows), section 7 (the one
  force-push exception), section 12 (what a test may read).
