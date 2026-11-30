# What one judged pair costs

**Last Updated**: 2026-11-30

**The short answer: 94.53 seconds for an average pair, and 110.98 seconds for the
slowest one.** That is a whole pair - both readings of it, the second with the
two summaries swapped - and not one model call.

Measured on 2026-09-18 over the 82 pairs of run `2026-09-18-35339202390`, on four
stock `ubuntu-latest` runners, on `Qwen3.5-9B-Q4_K_M`. Those rows were filed in the
judge's earlier pair ledger, which is deleted, so every figure below is a recorded
reading and cannot be recomputed from the repository. A re-run takes the same
column from `pair-verdicts` ([how to take this reading again](#how-to-take-this-reading-again)).

Before this run the judge's budget was sized from 77.6 seconds a call, which is a
number taken from summarising articles rather than from judging pairs
([pipeline-cost.md](../pipeline-cost.md)). Doubled for the two readings it said a
pair costs 155.2 seconds. The real average pair is 39 percent cheaper than that
and the worst one is 28 percent cheaper, so the old figure was not a safety
margin anybody chose - it was an unlabelled 1.64x guess.

## What was measured

One column, `decode_seconds`, on each judged pair row. It is wall clock inside
the model calls for that pair: the two readings added together, and nothing else
the shard did.

The run is an ordinary scheduled night, not a synthetic probe. Four shards judged
82 pairs between them off the published day of 2026-09-18, each shard on its own
runner with its own `llama-server`. 72 of the 82 pairs came back usable - the two
readings agreed - and an unusable pair costs the same two calls as a usable one,
so all 82 are in every figure here.

**A pair is a fair unit and a call is not.** The second reading re-sends the same
system turn and the same two summaries in the other order, so the server's prompt
cache serves part of it. Halving a pair figure to get a call figure would
therefore be wrong in a direction we know and by an amount we have not measured.

## Every figure, over all 82 pairs

| Reading | Seconds |
| --- | --- |
| Fastest pair | 72.80 |
| Median pair | 94.92 |
| **Average pair** | **94.53** |
| 90th percentile | 104.39 |
| 95th percentile | 107.95 |
| **Slowest pair** | **110.98** |
| Population standard deviation | 7.84 |

The slowest pair is 17.4 percent above the average. That is the spread one night
of real articles produces on one set of weights, and it is the reason a budget
sized on the average is a budget that fails on a hard night.

## The four shards did not agree

Each shard drew its own runner, and the machine a runner gives you can vary.

| Shard | Pairs | Fastest | Average | Slowest |
| --- | --- | --- | --- | --- |
| 0 | 21 | 85.38 | 94.24 | 107.60 |
| 1 | 21 | 80.29 | 95.69 | 109.45 |
| 2 | 20 | 72.80 | **88.24** | 104.48 |
| 3 | 20 | 88.61 | **99.89** | 110.98 |

**The luckiest shard averaged 88.24 seconds a pair and the unluckiest 99.89 - 13.2
percent apart, on the same night, on the same weights, minutes apart.** Nothing we
control reaches that choice. A per-pair figure taken from one shard would be off
by up to that much before any article is read.

## What this settles

**A shard's budget under the benchmarked model.** At the then-current cap of 150 pairs
over four shards, one shard drew at most 38 pairs. That is 59.9 minutes of model time
at the average pair and 70.3 minutes at the slowest one, against the former 175-minute work window:
the 200-minute bound less the 13 the venue spends before the judging process
starts and the 12 it keeps back for the records and the upload. That used an
estimated 34 percent of the window at the average pair and 40 percent at the slowest.

**Why the judging night is a workflow of its own.** All 150 pairs in one job is
3 hours 56 minutes at the average pair and 4 hours 37 minutes at the slowest, which
was over the former 175-minute work window and leaves 1 hour 23 minutes under the
6-hour ceiling GitHub kills a job at, before the digest pipeline's own work is
counted at all. The [Council clock](../../architecture/publishing/llm-council.md#the-clock-a-unit-stops-on-and-the-upload-that-runs-either-way)
owns the current bound; this reading does not size it for a different model.

## What this does not settle

**How a different model would read.** Every figure is `Qwen3.5-9B-Q4_K_M` on the
committed judging prompt. Change either and the number is gone, not scaled.

**What one call costs.** The prompt cache makes the two readings of a pair cost
different amounts, and this run did not time them apart.

**Whether a night at the cap behaves the same.** 82 pairs is what that night drew.
The cap is now 150, so the average over a full night is unmeasured until nights at
the new cap are read. The spread above is what argues it would not move far.

**What the judge costs when it is not the only thing running.** These four shards
had their runners to themselves.

## How to take this reading again

Every judged pair row in `pair-verdicts` carries `decode_seconds`, so a later run needs
no new instrument - only the day to read. Change the day in the list:

```powershell
python -c "import statistics as s; from pathlib import Path; from idhazh import ledger; from idhazh.contracts.ledger_name import LedgerName as L; from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict as P; v = [r.decode_seconds for r in ledger.load_days(Path('state'), L.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS, ['2026-11-18'], model=P) if r.decode_seconds is not None]; print(len(v), min(v), s.fmean(v), max(v), s.pstdev(v))"
```

A re-run replaces this page rather than adding a second one.

## See also

- [pipeline-cost.md](../pipeline-cost.md) - the 9.85 tokens a second reading the old derived figure came from.
- [how-the-content-similarity-judge-follows-its-thresholds.md](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - what the judge reads each night, and what the pair budget buys.
