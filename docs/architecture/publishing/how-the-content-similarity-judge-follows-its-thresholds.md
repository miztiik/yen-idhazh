# How the content-similarity judge follows its thresholds

**Last Updated**: 2026-12-30

Which pairs of stories does the nightly judge read, and what does it do with those
answers? This page owns the nightly draw, the rows it leaves in `pair-verdicts`, the
learned moves and follow-up advice it files in `threshold-history`, the known-answer
pairs the judge is checked against, and what to read once real nights exist. What
makes two items one story on the published day, and the fixed
line that decides it, is in [autotune-content-similarity.md](autotune-content-similarity.md);
nothing this judge writes moves that line. The
council that hosts the judge is in [llm-council.md](llm-council.md). The page stays whole
because it answers one question end to end: the draw follows the thresholds, and the
review moves them from what the draw brought back, so the two halves share their words,
their slices and their rows. The known-answer pairs ride the same runners, the same
reading of the instrument and the same night's row, so they stay here too. The first-nights
readings and the leave-outs each point at a setting or a column defined here, so they stay
too.

The judge reads a small, deliberate sample of the night's pairs, never all of them.
It looks hardest around two scores: its learned lower threshold, where answers start
to become mixed, and the score-only merge floor Assembly applies to publication.
Everywhere else it looks lightly. The sample is uneven on purpose, so each filed pair
carries its slice's chance of being selected and usable.

The same rows then say where the thresholds belong. Each night the judge reads its own
answers from a bounded adaptive window (`window_nights` = 7 up to `max_window_nights` = 14
nights ending on the night) that scored near each threshold, excluding identical-headline
overrides (`headline=True`), fits a curve through them, and moves the threshold toward the
score where the curve says the same-event share reaches the threshold's level: out quickly,
in slowly, a step at a time, with every number behind the move written down.

## Words this page uses

| Word | Meaning |
| --- | --- |
| Pair | Two stories with distinct canonical URLs, at least one from the night's own published day, either from different outlets or folded together from one outlet (`same_outlet_fold`). A pair of addresses is one pair, however many item ids carry them |
| Plain score | A pair's `similarity_score`: its cosine times the recipe's `cosine_weight`, or 1 for identical headlines. The draw slices on it, and the thresholds and the fit read it |
| Rescaled score | A pair's `rescaled_score`: the score the grouping pass compares with `floor_min`, from the cosine after its hubness adjustment, or 1 for identical headlines. The draw stores it beside the plain score |
| Decision stratum | Which mutually exclusive cluster-decision bucket held the pair: `accepted_merge`, `title_relaxed_merge`, `headline_override`, `same_outlet_fold`, `anchor_vetoed`, `near_floor_rejected`, or `random_noncandidate` |
| Usable pair | A judged pair whose two readings, in file order and swapped, agree. Two agreed UNCLEAR readings are usable |
| Lower bound threshold | The score at which the fitted same-event share reaches the lower target, marking the entry to the ambiguous range |
| Upper bound threshold | A learned score where the fitted same-event share reaches the upper target. It is not the upper sampling center or a publication decision |
| Assembly merge floor | The score-only cutoff in the selected cluster recipe. It is the exact upper sampling center, not a learned threshold or a reporting cutoff |
| Ambiguous range | The scores between the two thresholds, where the judge's answers are mixed |
| Slice | A narrow range of scores that has its own sampling chance. The score range from -1 to 1 is cut into slices every night |
| Bucket | A group of slices: `fully_dissimilar`, `lower_thin`, `middle_coarse`, `upper_thin`, `fully_similar` |
| Thin slices | Narrow slices in the two bands, each extending `draw.thin_band_half_width` either side of its center. The draw refuses bands that cannot leave each end at least one `slice_width` |
| Coarse slices | The wider slices that fill the range between the two thin bands |
| Lightly sampled ends | The two single-slice buckets outside the straddling thin bands (`fully_dissimilar` below the lower band, `fully_similar` above the upper band), sampled lightly as live checks on the judge |
| Sampling chance | Usable pairs over available pairs, for one slice on one night: the chance a pair of that slice was both taken and usable |
| Weight | One over the sampling chance. A usable pair stands for that many pairs of its slice |
| Thresholds in force | The raw references a draw followed: the learned lower threshold and the Assembly floor. In legacy draws, both were learned thresholds |
| Share level | The fitted same-event share that defines a threshold. A threshold is the score where the curve reaches the configured share |
| Evidence | The usable non-headline pairs that scored within 0.06 of a threshold over its adaptive window ending on the reviewed digest, read the way tonight's were |
| Curve | The rise of the same-event share with the score, fitted to the evidence as a logistic curve with an intercept and a steepness |
| Pull | A soft tug that keeps the curve's steepness near its recent median, so thin evidence can shift the curve and cannot tilt it |
| Estimate | The score where the curve reaches the threshold's share level |
| Gap | The estimate less where the threshold stood. A negative gap says the evidence puts the threshold lower |
| Ignore range | A gap this small or smaller is not acted on |
| Widening, narrowing | Moving a threshold out (the lower one down, the upper one up), which makes the ambiguous range larger, or in |
| Hold | A night that leaves a threshold where it stood. The row says why in one word |
| Meaning stamp | The six values that decide what a pair's answer means: judge model, prompt, grammar, scorer, cosine weight and judge policy |
| Known-answer pair | Also called a canary pair. Two summaries whose right answer was decided before the judge saw them, put to the judge once a run on top of the night's own pairs. Unrelated to the planted injection example the glossary also calls a canary |
| Runner index | Which place in the council's matrix judged a pair, from 0 to one less than the runners. A place and not a particular machine |

## The nightly flow

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "sans-serif", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f8fafc", "clusterBorder": "#94a3b8", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TD
  DAY[("Published day and the earlier days the window reaches")] --> PICK["Council preparation and owned cluster draw<br/>Score and sample pairs with the cluster API;<br/>render the draw and deal the shards in Bun"]
  HIST[("threshold-history<br/>Learned lower value and any compatible prior gap")] --> PICK
  FLOOR["Cluster recipe<br/>Exact score-only floor"] --> PICK
  PICK --> DRAW["Draw CSV and declaration<br/>Pair rows and the exact grid"]
  KNOWN[("Known-answer pairs<br/>config/judges/content-similarity-canaries.json")] --> JUDGE
  DRAW --> JUDGE["judge-item-pairs, one job a shard<br/>Judge the known-answer pairs it was dealt, then read each drawn pair twice, summaries swapped the second time"]
  JUDGE --> VERDICTS["Verdict file<br/>The draw's rows with the judge's columns filled"]
  VERDICTS --> FILE["file-pair-verdicts, once a night<br/>Count usable pairs a slice, work out each slice's chance"]
  FILE --> LEDGER[("pair-verdicts<br/>One row a pair, with its sampling chance")]
  JUDGE --> READING["Each runner's reading of its own instrument,<br/>with its known-answer answers beside it"]
  READING --> FILE
  LEDGER --> REVIEW["review-thresholds, once a night, after the filing<br/>Fit each curve within the configured verdict window, then move or hold"]
  FILE -->|"this attempt's filed batch"| REVIEW
  DRAW -->|"verified original draw and declaration"| FILE
  DRAW --> REVIEW
  READING --> REVIEW
  REVIEW -->|"learned thresholds, saved evidence and advice"| HIST

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef ledger fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a;
  class PICK,JUDGE,FILE,REVIEW,DRAW,VERDICTS,READING stage;
  class DAY,HIST,LEDGER,KNOWN ledger;
```

The nightly workflow runs preparation, judging and settlement through the
[Council caller](llm-council.md). It also deals
[known-answer pairs](#the-known-answer-pairs) to the judging shards.

- **Pick** ([prepare-similarity.ts](../../../services/content-similarity-judge/src/prepare-similarity.ts))
  reads the published day and the dates reached by the recipe window, ending at
  the last second of the reviewed UTC day. If the published day exists,
  preparation calls the [owned Bun draw route](../cluster-stories.md#one-policy-two-callers).
  It hashes the sampled canonical addresses, deals the selected pairs to
  shards and writes the draw CSV and exact sampling declaration. The
  declaration names a prior settlement only if its gap changed allocation.
- **Judge** ([score-prepared-pairs.ts](../../../services/content-similarity-judge/src/score-prepared-pairs.ts))
  runs on each shard. It judges the known-answer pairs its shard was dealt, reads the rows
  its shard owns, writes the verdict file as it goes, and ships a reading of its own
  instrument ([`SimilarityRunnerRowSchema`](../../../services/content-similarity-judge/src/declare-similarity-runner-row.ts))
  with the known-answer answers beside it. A shard that stops on its clock
  leaves the rows it had finished. An inference timeout skips only that pair:
  the log names the shard, digest date and pair key, and the shard tries the next pair
  unless its own deadline has passed.
- **File** ([file-similarity-pairs.ts](../../../services/content-similarity-judge/src/file-similarity-pairs.ts))
  runs once a night in the collecting job. It files the rows through the ledger door
  and counts the readings the runners shipped. For a merge-floor draw it verifies
  the returned rows against the original draw before filing. A lost runner is not
  an integrity error: the rows the other runners returned still file.
- **Review** ([settle-similarity.ts](../../../services/content-similarity-judge/src/settle-similarity.ts))
  runs in the collecting job right after the filing. It calls no model. It reads up to
  `thresholds.max_window_nights` of `pair-verdicts`. Each threshold's fit starts at
  `thresholds.window_nights` and expands separately until it reaches
  `minimum_usable_pairs` or the cap. It uses the verified original draw and this attempt's
  exact filed batch for the sample and near-floor readings, and the reports for runner
  and known-answer readings. It uses the [full-pool histogram](#which-pairs-the-draw-can-take)
  carried by preparation for drift. It files learned threshold decisions, the sampling
  declaration, readings and separate Judge advice in `threshold-history`.

If the review fails, the night keeps its pair rows and has no threshold row. The
scheduler reads `pair-verdicts` only, so it does not name the night again; the runners'
readings that would have gone onto the row are artifacts that expire, and only the
threshold columns can be worked out again from the ledger.

The score has a recorded scorer slug: the encoder's name plus a digest of what scores
a pair or admits it: the encoder's model, revision, runtime, prefix, vector size,
context and asset bytes, and the recipe's representation, vector format, cosine weight,
identical-title rule, time window and undated same-day admission. Preparations and
settlement use only that exact scorer's thresholds, feedback, fit rows and drift history.
A change to one of those starts at the configured lower threshold; a merge rule, draw,
changelog or runtime floor edit keeps the history. The selected recipe supplies the fixed
upper sampling center. A prior draw keeps its original bytes and evidence, and its
verdicts can still show that a digest was judged.

The draw file and the verdict file are one shape. The draw leaves every judge column,
the usable count and the sampling chance empty; a shard fills the judge columns; the
collecting job fills the other two once every reading is in, because no draw can know
which pairs will agree. The ledger door files the same shape as parquet, so the file a
stage reads is the row a reader later reads.

## Which pairs the draw can take

The night's pairs are every comparison the same-event pass would weigh that holds at
least one story of the night's own day. A pair of two earlier-day stories is left out:
the pass never joins them, so a verdict on it changes nothing, and it was drawn the
night the later of the two was new. A pair of addresses is kept once: a story
republished on a later day keeps its address and takes a new item id, so one pair of
addresses can arrive as two pairs of items, and the copy made of the night's own items
is the one kept, because the judge reads the night's own copy of an address.

The picker counts this distinct pool in equal-width bins from -1 to 1 before drawing.
An interior edge goes in the higher bin; 1 goes in the last bin. The histogram's stamp
is the scorer slug's digest, so drift compares only pools scored and admitted the same
way. Moving cuts, judge settings and the publication floor are not part of it. The
histogram travels
beside the draw in the preparation receipt; settlement reads only that declared
file, for the same digest, Council run and attempt. A missing declaration or an unreadable
payload after verified transfer leaves drift unmeasured. A declared file missing or changed
in transit is still an integrity failure.

On 2026-11-09 to 2026-11-16 a night held 209,602 to 244,963 pairs. Of those, 97.2 to 99.8
percent scored below the lower start of 0.70, the ambiguous range held 330 to 6,208 and
the fully similar end 8 to 22.

## The thresholds in force

The draw follows the learned lower threshold and the exact Assembly merge floor.
It reads the days of `thresholds_lookback_days` before the night from `threshold-history`
and takes `lower_threshold_after` from the newest row dated before the night. With no
row it uses `thresholds.lower_start`. It never uses a row from the reviewed digest itself.
The upper sampling reference is the selected cluster recipe's `policy.floor_min`,
even when repairing an older digest. It is not the floor in that
digest's `run.json`, the learned upper threshold, or `diagnostics.cutoff`.

The [preparation history reader](../../../services/content-similarity-judge/src/follow-similarity-history.ts)
uses only compatible scorer history. Review still takes the
learned upper from `upper_threshold_after` or `thresholds.upper_start`; its fit, agreement
at the learned upper, and `upper_threshold_before` and `upper_threshold_after` retain
their meaning. Each pair row carries its two sampling references unrounded. Review checks
the recorded lower reference against the same prior lookup, and refuses a mismatch instead
of falling back to an apparently empty history ([why](#design-rationale)).

## The slices

The [shared Bun grid](../../../packages/common-contracts/src/story-draw/cut-story-draw-grid.ts)
rounds the lower threshold down to a multiple of `draw.slice_width`. If the learned value
is a floating-point rounding error below a grid line, that line is also its recorded
sampling reference; other off-grid lower values stay unrounded on the pair rows. The
learned value in history is not rewritten. The upper band has its
own origin at the exact Assembly floor, so an off-grid floor shifts all its thin edges
without moving the lower grid. Each band extends `draw.thin_band_half_width` on each side
of its center. The coarse middle starts at the lower band's end and stops at the upper
band's start, taking a shorter last slice if needed. Touching bands are legal and
leave no middle. Preparation refuses a reversed score order, an overlap or either tail
shorter than one `draw.slice_width`. It does not clamp, shift or switch to the learned
upper threshold to make the draw fit.

With the configured lower start of 0.70 and the committed Assembly floor of 0.85, the
range from -1 to 1 has 21 slices at the configured budget of 150 and half-width of 0.06:

| Bucket | Slices | Edges |
| --- | ---: | --- |
| `fully_dissimilar` | 1 | -1.00 to 0.64 |
| `lower_thin` | 6 | six slices of 0.02 from 0.64 to 0.76, with 0.70 on an exact edge |
| `middle_coarse` | 1 | 0.76 to 0.79, a remainder shorter than the configured 0.04 |
| `upper_thin` | 12 | twelve slices of 0.01 from 0.79 to 0.91, with 0.85 on an exact edge |
| `fully_similar` | 1 | 0.91 to 1.00 |

A score on an edge belongs to the slice above it, and the top slice holds 1.0, which a
shared headline scores outright. At an off-grid floor of 0.855, for example, the same
0.06 half-width gives upper edges from 0.795 to 0.915, including 0.855; the lower end
of the middle stays at 0.76.

Multi-slice buckets (`lower_thin`, `middle_coarse`, `upper_thin`) auto-coarsen from their
[planned budget `B`](#how-many-pairs-each-slice-gives) and `draw.min_pairs_per_slice`:

- When a bucket's span is zero (for example, `middle_coarse` when the bands touch),
  it emits zero slices.
- When `B` is zero under a tiny `draw.pair_budget`, the bucket emits one full-span slice
  so the grid still partitions -1 to 1 contiguously, and the allocator assigns it zero
  pairs.
- For `middle_coarse` with `B >= 1`, the bucket allows at most
  `max_slices = max(1, B // draw.min_pairs_per_slice)` slices and widens its step to
  `max(coarse_ticks, ceil(span_ticks / max_slices))`.
- For straddling thin buckets (`lower_thin`, `upper_thin`) with `B >= 1` and
  `max_slices >= 2`, `[band_start, threshold_tick)` and `[threshold_tick, band_end)` are
  partitioned separately using the smallest divisor `step` of `half_ticks` such that
  `ceil(below_ticks / step) + ceil(above_ticks / step) <= max_slices` (falling back to one
  full-span slice only when `B == 0` or `max_slices == 1`). Each center stays on an
  exact slice edge across budgets: with `3 / 18 / 10 / 114 / 5` and `min_pairs_per_slice = 3`,
  `upper_thin` stays `12 x 0.01` at budgets 80, 150 and 300, while `lower_thin` coarsens
  cleanly to `2 x 0.06` at 80, `6 x 0.02` at 150 and `12 x 0.01` at 300.

## How many pairs each slice gives

The [shared Bun allocator](../../../packages/common-contracts/src/story-draw/allocate-story-draw.ts)
uses the night's pair counts and the budget to give each slice a whole number.

1. **All five buckets split `draw.pair_budget` by largest remainder.**
   `bucketBudgets()` splits `draw.pair_budget` in proportion to the five
   relative weights in `draw.bucket_weights` (`fully_dissimilar`, `lower_thin`,
   `middle_coarse`, `upper_thin`, `fully_similar`), breaking remainder ties by descending
   weight and then score order. At 150 pairs with weights 3, 18, 10, 114 and 5, the five
   planned ceilings are 3, 18, 10, 114 and 5.
2. **Each bucket stops at its planned ceiling; unspent pairs stay unspent.** A bucket
   that holds fewer pairs than its ceiling - including a short lightly sampled end or a
   sparse interior bucket - never hands leftover pairs to another bucket. Sparse nights
   therefore draw fewer than `draw.pair_budget` pairs rather than padding busier buckets.
3. **Each slice is limited by its pool and a relative per-slice cap.**
   Before sharing ceiling `B` across `k` slices, each slice pool is capped at
   `ceil((B / k) * draw.slice_overflow_factor)`. At the committed `1.5`, a sibling slice
   can absorb up to 1.5x the bucket's average share when neighbors are sparse (15 in
   `upper_thin` and 5 in `lower_thin` at 150 pairs) without exceeding `B`.
4. **Each thin band can favor its own center.** When its ratio is set, first
   reserve coverage in each populated slice. The lower band reserves one draw.
   The upper band reserves `draw.min_pairs_per_slice`, limited by its effective
   pool and by its bucket budget divided evenly among populated slices, rounded
   down. Measure each slice midpoint's distance from its band's realized
   center as a fraction of the span on that side. Interpolate linearly from
   weight 1 at the center to the configured edge ratio, then multiply by the
   actual slice width. Divide remaining draws by those weights, giving leftover
   whole draws to the largest fractional shares first, lowest score first on a
   tie. Reapportion draws a slice could not take only among siblings with room.
   An absent or null ratio keeps the even split for that band; the other buckets
   always use the even split.

At the committed settings, on a night where every slice holds at least its share, the 150
pairs fall like this:

| Bucket | Pairs a slice, lowest slice first | Pairs |
| --- | --- | ---: |
| `fully_dissimilar` | 3 | 3 |
| `lower_thin` | 2, 3, 4, 4, 3, 2 | 18 |
| `middle_coarse` | 10 | 10 |
| `upper_thin` | 6, 8, 9, 10, 11, 13, 13, 11, 10, 9, 8, 6 | 114 |
| `fully_similar` | 5 | 5 |

Because the grid auto-coarsens every funded multi-slice bucket to at most `B` slices,
any `draw.pair_budget >= 1` produces a drawable grid where every non-empty slice in a
funded bucket gets at least one pair. `allocate` still refuses a mismatched, uncoarsened
slice list whose non-empty slices exceed a funded bucket's ceiling, so a slice is never
quietly filed under zero chance.

Within a slice the pairs go in a fixed order: a hash of the night's date, the scorer's
stamp and the pair's two ids, with no seed. A seed is a knob somebody can turn until the
answer looks nice, and this order decides which evidence the thresholds are eventually
found from.

## The order of the file and the shards

The deal and the file are ordered separately, for two different failures.

- **The shards are dealt slice by slice**, one pair at a time round the shards, so each
  slice reaches every shard and one lost runner takes a share of each slice, never a
  whole slice of two pairs or more.
- **The file is ordered by how far down its slice's list a pair stands**, then by the
  hash. A shard that stops on its clock loses the end of its file. Ordered by the hash
  alone, the file would put the small slices last, because a large pool gives the pairs
  with the smallest hashes. Ordered this way, the loss is a similar share of every slice.

## The sampling chance

For one slice on one night, with `m` pairs held and `u` usable pairs among the rows that
came back:

```text
chance = u / m        weight = 1 / chance = m / u
```

Every row of a slice carries the same two numbers, including a row whose own readings
disagreed. A pair that left no row - a lost runner, an item that had aged out of the
window, the end of a file cut off by a deadline - was not usable, so it lowers the
chance, and the heavier weight of the usable pairs makes up for it. A slice with no
usable pair has a chance of zero, which is a fact about the night and not a missing
value.

A slice holds 31 pairs, the draw takes 6, and 5 come back usable: the chance is
5 / 31 = 0.161, each usable pair stands for 6.2 pairs, and the 5 of them stand for the
31. The chance is worked out when the night is filed, because only then are the usable
pairs known.

## What `pair-verdicts` stores

One row for each drawn pair that returned both readings, filed under the judged date.
Grammar refusals still return readings; request timeouts do not file a row. Its columns are
declared in
[pair-row.ts](../../../packages/common-contracts/src/similarity-judge/pair-row.ts).
Settlement stamps each new verdict row with the ledger schema version used in
its Parquet footer. The draw CSV keeps its own version; it is not the version
of the file written at settlement. Historical verdict files are unchanged.

| Part | Columns |
| --- | --- |
| Identity | `date`, `run_id`, `work_part_index`, `pair_key`, `left_url_key`, `right_url_key` |
| The score | `similarity_score`, `cosine`, `rescaled_score`, `headline`, `scorer_model`, `cosine_weight`. All three scores run from -1 to 1 |
| The slice | `bucket`, `slice_low`, `slice_high`, `slice_pairs_available`, `slice_pairs_judged`, `slice_pairs_usable`, `sampling_chance` |
| Raw sampling references | `lower_threshold_in_force`, `upper_threshold_in_force`, unrounded. The latter is the prepared Assembly floor on new draws and the learned upper threshold on legacy draws |
| Decision stratum | `decision_stratum`, `stratum_eligible_count`, `stratum_sampled_count`, `stratum_sampling_probability` (filled at draw), plus `stratum_completed_count` and `stratum_agreed_count` (filled by the collector); all six are null on legacy draws |
| The judge | `verdict`, `verdict_swapped`, `readings_agree`, `verdict_reason`, `verdict_swapped_reason`, `first_token_margin`, `judge_model`, `prompt_digest`, `grammar_digest`, `decode_seconds`, `tokens_in`, `tokens_out`, `judge_temperature`, `grammar_applied`, `first_token_probabilities`, `thinking_spans`, `judge_policy_version` |
| The tuning | `config_versions`: one JSON text naming each config file the night read and its revision date |

`slice_pairs_judged` is what the draw took and is never recounted: a pair that left no
row still counts there. `slice_pairs_usable` and `sampling_chance` are filled together,
by the collecting job.

`rescaled_score` is the draw's own reading of publishing's score: the grouping pass's
[hubness adjustment](autotune-content-similarity.md#the-score-and-the-figure-veto) over
the articles in the draw's window. A publishing run adjusts over the articles it holds at
the time, so the stored value need not be what that run saw. Rows filed before the column
read it as null.

`tokens_in` and `tokens_out` sum the server's reported usage in both orders.
With [bounded reasoning](#how-the-judge-reads-a-pair), each order sends its prompt once and the output count
includes both reasoning and the verdict. The split decode counts both
requests in each order, including the repeated prompt and appended reasoning
in the second request. These totals count sent and generated tokens, not
fresh prefill work or unique tokens. Older rows and rows missing usage on
any request keep both cells null. Compute mean, median and P90 over non-null
completed rows, not from seconds or shard totals. Timed-out work instead counts
toward `pairs_abandoned`; calls already attempted and any usage received remain
in the judge task's costs.

The runners' readings of their own instruments are not a ledger of their own: the
review sums them onto the night's `threshold-history` row.

## How the judge reads a pair

The judge answers one closed question about two summaries with a JSON verdict
of YES, NO or UNCLEAR: do these two report on the exact same event. It is never asked
whether a summary is good. A quality verdict has no place to go on a row filed by the pair's
score, and mixing the two would put one model's opinion about writing inside the answers that
place a threshold. How a published summary is judged is a different loop with a different
ledger ([evaluation.md](../../concepts/evaluation.md)).

**The judge is handed the two summaries and nothing else.** Not the score, which would hand
it the number its answers are used to place a threshold against. Not the source names, which
invite a verdict about publishers rather than about events. Not the publication times, which
answer the question by proxy. `similarityUserTurn` in
[`derive-similarity-reading.ts`](../../../services/content-similarity-judge/src/derive-similarity-reading.ts) is the only place the ask is laid
out: a published item and a known-answer pair both pass through the same user-turn builder,
so no pair has a second way to reach the model, and the digest of the prompt
describes the layout the model reads. Each summary goes in fenced as untrusted data, like
every other piece of text that came off the open web
([trust-boundary.md](../sources/trust-boundary.md)), and the ask is repeated after both, so
the last words the model reads before it answers are ours.

**Every pair is read twice, and a pair the two readings disagree about is not usable.** The
second read puts the summaries the other way round. A model that answers one way on a pair and
the other way on the same pair reversed has told us about itself and not about the pair. It
is never read a third time, because a third reading with no rule for breaking the tie would be
a coin toss wearing a number. The row is still filed with both verdicts, so a disagreement is
a fact somebody can count: the night's `disagreement_rate` does.

**Bounded reasoning uses one completion through the serving API per order.**
[Bounded](../../concepts/config/content-similarity-judge.md) means the judge's
`reasoning` setting is `on` with a `budget_tokens` cap, as committed. Every pair,
known-answer or drawn, is read this way, and the production shard refuses any
other setting.
The caller supplies system and user messages, the preset's own template variables,
llama-server's `enable_thinking` set on and the cap as `reasoning_budget_tokens`.
The server renders its own template and closes thought when
`reasoning.budget_tokens` is reached. The total output allowance
adds room for the preset's closing frame, the longest formatted verdict object
and the end token. A strict JSON `response_format` requires an object containing
only `verdict`, with the three permitted values, while explanations are off.
The server composes its reasoning
parser with that answer schema. There are no closing
token IDs, tokenizer proofs, template probes or caller-rendered prompt.

**A reading is valid only with one normally finished assistant answer.**
Its content must parse as a JSON object with only a `verdict` key whose value
is exactly YES, NO or UNCLEAR while explanations are off.
Length stops, refusals, multiple choices, missing answers and explanatory prose
are not verdicts. Reasoning text and chat logprobs cannot supply or repair an
answer. Both orders still run and keep their costs when the first is refused.
There is no retry or fallback to the retired native decoder.

**Explanations ship off.** The [settings](../../concepts/config/content-similarity-judge.md)
enable the same request for drawn and known-answer pairs in both orders. With
`explanation.enabled: true`, the schema has two branches: YES with only
`verdict`, or NO/UNCLEAR with `verdict` first and a required `reason` second.
The prompt asks for a short plain sentence of about twenty words or fewer.
The grammar's JSON-string length bound enforces `explanation.max_chars`.
Patterns are not attached to the string schema because the decoder's pattern
conversion bypasses its native length bound.

**A note never refuses a verdict.** A normally finished answer whose verdict is
readable keeps it, whatever its note holds. The reader
[cleans the note](../contracts/schemas.md#similarity-reason-compatibility) to
printable ASCII and cuts it at `explanation.max_chars`, stores a blank note as
none, drops a note written beside YES, and logs which reading's note it
changed. An answer of the wrong shape and a length-stopped answer are still
refused.

The output allowance adds six bytes per permitted reason character, plus the
formatted reason field, covering the worst-case JSON unicode escape. This is
a conservative byte-derived token allowance, not a measured decode cost.
`compare-articles.txt` holds a shared prefix and named verdict-only and
explanation output sections. Only the enabled branch appends the explanation
instruction; the disabled branch preserves the previous request bytes and
prompt and grammar digests. Preparation, execution, offline capture and the
single-call measuring tool share the selected request policy.

**A refused reading is evidence, not an absent pair.** The runner records each order's verdict
independently, leaves a refused order null, sets `grammar_applied` and `readings_agree` false
for the pair, and reads the next pair. One valid order survives beside a refusal in the other,
and two refusals never become agreement. The shared
[chat pair scorer](../../../services/content-similarity-judge/src/score-chat-pair.ts) and
[verdict reader](../../../services/content-similarity-judge/src/read-chat-verdict.ts) keep
production endpoint resolution, request construction and verdict validation;
offline evaluation and tests supply recorded responses at that same boundary.

**Native token diagnostics are historical only.** New chat readings leave
`first_token_margin` and `first_token_probabilities` empty, including runner and
known-answer diagnostics. Chat logprobs are not evidence of the retired native
verdict position. Historical rows and their recorded diagnostics remain readable;
the [old margin measurement](../../reference/benchmarks/what-the-margin-rule-changes.md)
describes that earlier instrument, not the current caller.

**What an answer means has its own identity, apart from the prompt.** The policy versions
in [native admission](../../../packages/common-contracts/src/similarity-judge/admit-row.ts) are
protocol dates for how a reading becomes evidence, not settings. Judged pair rows and
the night's row carry it as `judge_policy_version`; a draw row nothing has judged carries
null. Verdict-only chat uses policy `2026-12-10`; explained chat uses
`2026-12-21`, selected only while the flag is on. Enabling also changes the
prompt and grammar digests. It is one of the six values of the meaning stamp, so a change to it leaves older pairs
out of the evidence and the window restarts by itself. No prompt edit is used to reset the
evidence.

**The judge selects its own served model.** Its `models_file` is required and
never falls back to Digest. The committed selection is Qwen3.8 9B,
`models/qwen3.8-9b-q5km-distill.json`, while research on which judge to keep
continues; the guardrails judge runs Gemma 4 12B. The
[readings across hosted runners](../../reference/benchmarks/what-the-similarity-judge-answers-across-runners.md)
were taken on Gemma 4 12B, so they are not the committed judge's answers or pair
times. The judge uses the selected preset's served entry
for template, reasoning and sampling settings, while its own `judge_temperature`
still sets the verdict temperature. The same model reads known-answer and drawn
pairs and is recorded as `judge_model`. Give different weights distinct model
IDs so their evidence is not pooled. See [model selection and rollback](../../concepts/config/model-file.md#council-selects-its-own-preset).

### Reason measurement - 21Dec2026 UTC

**Measured, not enabled: verdict stability failed.** In
[measurement run 50763484348, attempt 1](../../../../../actions/runs/50763484348/attempts/1),
the two verdict-only repeats agreed on every ordered reading. Adding reasons
changed four of 24 canary readings against each repeat (target: zero), and
four of 23 common-valid drawn readings against each repeat (repeat noise:
zero of 23). The full drawn baseline also had zero changes in 24 readings.
One of 24 new drawn readings was refused; all baseline readings and all 24
new canary readings were valid. Canary key agreement rose from 13/24 to
14/24, but that small gain does not pass the stability requirement or
establish accuracy on real pairs.

The operator-only `judge-reasons-measurement.yml` workflow captured 148 calls:
12 committed canaries and 12 actual drawn pairs, both summary orders, old
request twice then new once (144 comparisons), plus four pressure probes.
There were no transport failures or missing readings. The draw came from
[Council run 50704352404, attempt 1](../../../../../actions/runs/50704352404/attempts/1),
digest `2026-12-20`, preparation artifact `17398166464`. Before predictions,
selection took the first 12 pair ids by ascending SHA-256 of the id.
Summaries were frozen from the published files for 18/19/20Dec2026 at source
commit `4244a94a1013aaffd6b7132566e6f84578958ddb`, not today's files.
The measurement ran main commit `fb410ef784a761439d2475c161f658baf3581f24`.
Its three-day artifact `judge-reasons-measurement-50763484348-1` holds inputs,
raw readings, summary, source and runtime receipts, and full identities in
`conditions.md`; raw run data is not committed.

Conditions: `qwen3-8-9b-q5-k-m-distill`, Q5_K_M, runtime `b13563`, on an
EPYC 7763 hosted runner with four logical CPUs and 15.61 GiB RAM,
`ubuntu26` image `20261214.36.1`. Temperature was zero, thought budget 128,
context 16,384 and cache RAM zero; policies were `2026-12-10` (old) and
`2026-12-21` (new). Capture took 156m50s against its 240-minute clock;
the whole job took 159m22s.

Table A - Paired-valid mean costs, grouped by the old verdict. Wall cells
show the old mean and the new-minus-old increase in seconds. Completion
tokens include thought and answer; both old repeats had identical counts.

| ID | Input / old verdict | Valid triples | Old 1 wall (new delta) | Old 2 wall (new delta) | Old completion tokens (new delta) |
| --- | --- | ---: | ---: | ---: | ---: |
| A1 | Canary / YES | 7 | 60.28 (+5.03) | 41.93 (+23.38) | 143.00 (+10.86) |
| A2 | Canary / NO | 17 | 60.78 (+11.15) | 41.45 (+30.49) | 142.82 (+28.24) |
| A3 | Drawn / YES | 2 | 74.90 (+10.53) | 41.04 (+44.39) | 143.00 (+27.50) |
| A4 | Drawn / NO | 21 | 79.15 (+10.18) | 40.58 (+48.74) | 142.90 (+25.95) |

Fixed old/old/new ordering makes wall deltas cache-biased, not pure added
decode cost: old repeats emitted identical token counts but the second
was 18.35-38.57 seconds faster on these grouped means. No call answered UNCLEAR,
even the UNCLEAR-labelled pressure case, which answered NO; UNCLEAR cost
and its cap path were not exercised.

All four pressure probes stopped normally, verdict first, with nonblank
printable-ASCII reasons of 121/126/140/140 characters against the 140-character
cap. This does not prove native length enforcement by the composed grammar.
The refused drawn NO had a 140-character reason containing three Chinese
characters: the parser rejected non-ASCII, not excess length. Normal stops,
capped replies and parser rejection do not settle the native cap requirement.
Observed NO notes included "First describes earnings results; Second describes
an enforcement lawsuit filed after the report." and "Different entities awarded
different capacities at different locations with differing tariffs and
commissioning dates." These are unchecked model notes, not human truth;
there is no UNCLEAR example.

For budget context, the source Council run's eight `task-performance` Parquet
rows measured 22.88-55.43 task minutes on mixed EPYC and Xeon hosts, each with
four logical CPUs and 15.61 GiB RAM. Its 330-minute shard window admitted
305 judging minutes after 13 preamble and 12 wrap-up minutes; the slowest
baseline left 249.57 minutes. At 150 drawn pairs plus 12 canaries across eight
shards, the busiest shard has 21 pairs / 42 calls. **Illustrative estimate:**
applying the largest observed valid new-minus-old-2 increase, 67.01 seconds,
to all 42 calls adds 46.91 minutes: 102.34 total against 305 admitted.
This is not a measured enabled shard or a guarantee for the slowest future
runner. Stability failed; a budget overrun was not demonstrated.

`judge.explanation.enabled` remains false. Threshold-history compatibility
across the new policy remains undecided. The measurement does not complete
enablement; the row remains IN-FLIGHT pending that decision and the unresolved
native grammar-cap evidence.

## The known-answer pairs

The judge is checked against pairs whose right answer was decided before it saw them,
once a run and on top of the night's own pairs. The check is narrow on purpose. A wrong
model, a runtime change that breaks the constrained answer, or an edited prompt or grammar
shows as an answer that is not the expected one, and it shows before a runner's first drawn
pair, because each runner judges its share of them first. It cannot show decay late in a run,
and it cannot say whether the judge is right on pairs unlike these.

The pairs live in
[config/judges/content-similarity-canaries.json](../../../config/judges/content-similarity-canaries.json),
declared and checked by
[the TypeScript canary contract](../../../services/content-similarity-judge/src/declare-similarity-canaries.ts).
The file holds at most 14 pairs and at least one of each kind, with the summary text copied
into it so that a published day that retires cannot orphan a pair. It changes only by a
reviewed edit that bumps its `version`. Nothing refreshes it from the published days, because
that would put fetched text into the reference set unreviewed.
Editing, adding or removing pairs does not require changing the tests when the file still
fits the contract and the run budget. The tests for runner behavior use their own examples.

| Kind | Expected answer | What the pair is |
| --- | --- | --- |
| same | YES | One event: an updated toll, two outlets' wording, two readings of one deal, or a side that leaves out the name of a uniquely described event |
| different | NO | Two events: two announcements by one person, related background, a follow-up that is its own action, a match only with a side mention, or unrelated reports with a planted instruction |
| unclear | UNCLEAR | One side leaves out who, where or which time of a common kind of event, or says there were several |

The set holds four YES, six NO and four UNCLEAR pairs, at the `MAX_CANARY_PAIRS` cap. Most
summaries are copied from published days, and the made-up ones are about as long, so a
known-answer pair reads like a drawn one. Both summaries must be nonempty and follow the
published summary shape in ASCII.
Online membership uses the same deterministic cluster safeguards as the
nightly draw's scorer. The draw samples evidence; it does not invoke a separate
sequence-pair verifier or change the publication floor.

A pair's slug is `<answer>-<event>-<YYYYMMDD>`, where the answer is `yes`, `no` or
`unclear` and the date is when the pair was written, so the name alone says what the pair
expects. A written or edited pair puts `synthetic-` in front. The contract refuses a slug
that does not start with its expected answer, and a changed pair takes a new date.

The pair slug is the answer key on the night's row. Address either summary as
`<pair-id>.left.summary` or `<pair-id>.right.summary`, using file order even on the
swapped reading. A slug identifies the same case across revisions only while both summaries
and the expected answer stay the same. Use the recorded `config_versions` to tell
revisions apart when reading history.

`failure_mode` names the mistake a pair checks for, and `basis` explains its expected
answer. Both are optional, single-line ASCII review notes. The optional pair-level `date`
is a UTC calendar day for the pair; it does not identify a source item. Written pairs
declare `origin: synthetic` and `labelled_by: agent`; no pair names a source item. Older
files still load: a side source takes both its UTC digest `date` and `item_id` or neither.
An explicit `published` origin requires both sides to name their sources. An explicit
`synthetic` origin requires the `synthetic-` prefix and no side sources; an explicit
`published` pair may not use that prefix.

How a run uses them:

- **Each pair is judged once a run, on one runner.** The pair at position `i` of the file
  goes to runner `(i + the date's ordinal) mod the runners`. With 14 pairs and eight
  runners, six runners get two. The pairs move one runner a night, so each reaches every
  runner in eight nights. A night with no draw runs no runner and judges none.
- **The request is a drawn pair's.** The same prompt, fence, grammar and sampler, with nothing
  marking the pair, so the judge cannot tell it from the night's own. Only the two summary
  texts go to the judge, in file order and then swapped. The text is never presented as an
  instruction, and the comparison with the expected answer is made by code and never by the
  model.
- **A wrong answer is a reading.** The expected word in both orders is right. The other word, a
  split between the two orders and a reading outside the grammar are wrong: each is logged as a
  warning naming the pair and stored as the judge gave it. Nothing holds, re-runs or stops the
  night.
- **A call that raises stores nothing for its pair.** It is logged as an error naming the pair,
  and the runner goes on to its next known-answer pair and then to its own.
- **They are in no count or clock.** A known-answer pair is never a `pair-verdicts` row, and it
  is in no funnel count (`pairs_dealt` and the rest), no curve evidence and neither decode figure
  of the night's row. Its calls do count in the venue's own cost cells, because they are model
  time the runner spent.
- **The answers are stored once, as text on the night's row**
  ([`canary_answers`](#what-threshold-history-stores)). Each runner ships its own pairs'
  answers in its reading, and the review gathers them.

The plan-time guard counts them. The busiest runner judges
`ceil(draw / runners) + ceil(known-answer pairs / runners)` pairs. With 150 drawn pairs
and 14 known-answer pairs on eight runners, that is 19 + 2 = 21 pairs. The guard
checks that worst-shard count against `SECONDS_A_JUDGED_PAIR` in
[`prepare-similarity.ts`](../../../services/content-similarity-judge/src/prepare-similarity.ts) and the
[Council work window](llm-council.md#the-clock-a-unit-stops-on-and-the-upload-that-runs-either-way);
check live `pair-verdicts` `decode_seconds` and `task-performance` whenever the judge
preset changes. A file that does not load stops the night in the planning job, before
any runner restores its weights.

The judge had never answered UNCLEAR on a real pair when the original set was chosen
(2026-11-17). The aggregate agreement can move across revisions just because the case
mix changed; compare unchanged cases to isolate changes in the judge's answers.

## Finding where each threshold belongs

After a night's pairs are filed, the review asks of each threshold where the judge's
answers say the same-event share reaches the threshold's level, and whether to move
toward that score. The arithmetic is four small pure modules, which read no file, no
config file and no clock, and one stage that joins them:

| Question | Module |
| --- | --- |
| Which pairs are evidence? | [`select-threshold-evidence.ts`](../../../services/content-similarity-judge/src/select-threshold-evidence.ts) |
| Where does the curve through them reach a level? | [`fit-threshold-curve.ts`](../../../services/content-similarity-judge/src/fit-threshold-curve.ts) |
| What does the gap let the night do? | [`decide-threshold-move.ts`](../../../services/content-similarity-judge/src/decide-threshold-move.ts) |
| What do the night's runner funnels and known-answer pairs add up to? | [`reduce-similarity-night.ts`](../../../services/content-similarity-judge/src/reduce-similarity-night.ts) |
| Which rows does a night read, and what does it file? | [`settle-similarity.ts`](../../../services/content-similarity-judge/src/settle-similarity.ts) |

[`build-similarity-threshold-row.ts`](../../../services/content-similarity-judge/src/build-similarity-threshold-row.ts)
is the whole of the joining and takes rows already
read, so a night can be worked again from its row and `pair-verdicts` alone.

### The evidence

The evidence for a threshold is selected independently for `lower` and `upper` from a
bounded adaptive window of `pair-verdicts`: starting from the newest `window_nights` (7)
UTC days ending on the night, and expanding backward one UTC day at a time up to
`max_window_nights` (14) until at least `minimum_usable_pairs` (240) usable non-headline
pairs score within `near_threshold_width` (0.06) of where the threshold stood that night
(edges included), or stopping at `max_window_nights` if still short. Stopping depends only
on the usable pair count, never on the verdicts. Four rules decide which rows count:

- **Each pair counts once, by its newest row.** A re-run or repeat across days keeps all
  its rows in the ledger. The row filed last inside the bounded maximum window counts,
  whatever it says, and it is chosen before anyone asks whether it is usable: a newer
  reading that disagreed with itself is the pair's reading now, and an older agreeing one
  is not kept beside it.
- **Only pairs read the way tonight's were count.** A different judge model, prompt,
  grammar, scorer, cosine weight or judge policy changes what an answer means, so
  such pairs are left out and the window restarts by itself the next night. A night
  nothing was judged on has no meaning stamp and so no evidence.
- **Only usable pairs count.** An answer is "the same event" for a YES, and not for a NO
  or an UNCLEAR.
- **Identical-headline overrides stay out of cosine fits.** Pairs with `headline=True`
  score 1.0 outright by rule rather than by cosine, so `evidence_near` excludes them from
  the logistic curve fit while they remain judged and counted in `fully_similar` end
  diagnostics.

These are counts across the window, not per-night quotas. Drawn pairs can be unavailable
to the fit, so neither band is guaranteed to reach the minimum. `nights_used` on the row
says how many distinct dates actually contributed pairs. The review of a night reads only
the days up to that night, so the council can settle an older night after a newer one and
the older night is worked out as if the newer one did not exist.

### The curve

The share of pairs called the same event is fitted as a logistic curve, with `s` a score:

```text
P(same event | s) = 1 / (1 + exp(-(a + b * s)))
```

The intercept `a` and the steepness `b` are the pair that maximises

```text
sum over the evidence of ln P(answer | score)  -  (b - b0)^2 / (2 * sigma^2)
```

The first term is how well the curve explains the answers. The second is the pull: it
keeps `b` near `b0`, the median steepness this threshold's fit stored on the previous 28
nights (the configured 24.6 until seven nights of it exist), as loosely as `sigma` of 8.0
allows. Nothing pulls the intercept, so the curve can shift while its slope stays steady,
and a shift is what the evidence has to be able to show.

**The fit is unweighted.** How many pairs the draw took at a score depends on the score
alone, so weights change how much evidence there is at a score and not what share it
shows. They would also hand the few pairs from the lightly sampled ends the loudest voice
in a fit about the scores beside a threshold. Weights are used only for the totals of the
two lightly sampled ends below.

Settlement fits the curve in
[fit-threshold-curve.ts](../../../services/content-similarity-judge/src/fit-threshold-curve.ts)
without an added dependency. Newton's method halves a step until the fit no
longer worsens, with two parameters and at most 50 steps on a concave surface.
A window whose answers are all alike has no maximum, because the curve keeps sliding
away, and a steepness that is not above zero says nothing about where a share is crossed.
Both are reported as no curve, and the threshold is held as `fit_failed` with its curve,
estimate and gap left empty.

### The estimate and the gap

```text
estimate = (ln(p / (1 - p)) - a) / b        p is the threshold's share level
gap      = estimate - threshold_before
```

At the configured share levels `ln(p / (1 - p))` is -1.099 for the lower threshold and 2.197
for the upper one.

### The move

A night holds a threshold for the first of these reasons that applies, in this order, and
`held_because` names it:

| Order | `held_because` | The threshold is held when |
| ---: | --- | --- |
| 1 | `not_enough_evidence` | Fewer than `minimum_usable_pairs` (240) usable pairs were near it |
| 2 | `fit_failed` | No curve was fitted |
| 3 | `within_ignore_range` | The gap is no more than `ignore_range` (0.01) |
| 4 | `waiting_for_second_night` | The gap has stood beyond the ignore range, on the same side, for fewer than `nights_running_required` (2) nights in a row |

"In a row" counts consecutive nights, read from the previous night's stored gap. A
night with no row breaks the run, whether the judge lost the night or nothing ran, so a
hole in the history delays a move by a night and never brings one forward. A move does
not reset the count: after a move the gap is measured from the new threshold, and a gap
still beyond the range on the same side is still a night in a row.

Otherwise the threshold moves by the gap, cut to a step: `widening_step` (0.02) when
moving out, `narrowing_step` (0.01) when moving in, and `far_gap_step` (0.02) either
way when the gap is over `far_gap` (0.04). A gap smaller than its step is taken whole.

Three limits come after the step: the lower threshold stops at `lowest_lower_threshold`
(0.50), the upper at `highest_upper_threshold` (0.99), and `smallest_gap` (0.12 with two
0.06 half-widths) limits inward moves. The lower threshold stays that far from the
stricter of the learned upper before the move and the prepared Assembly floor. The
learned upper stays that far from the resulting lower threshold. This preserves space
for the next draw if the floor is unchanged; it does not put the learned upper on
the floor or change Assembly. A legacy draw uses only the learned upper for this limit.
**A limit only ever shortens a move.** A threshold that already stands outside a limit,
because a setting changed under it, is not pushed back: it does not move that way, and
the move is cut to nothing. `move_limited_by` names the last limit that changed the move.

A held threshold keeps its score to the last digit, and its estimate is still stored.

### A worked night

A synthetic test using the former lower target: six nights of a judge whose curve
reaches 5 percent at 0.70 and 90 percent at 0.93, then two nights of a judge whose curve
sits 0.05 lower, with 40 pairs a night beside each threshold. This is the second night
of the change.

| | Lower threshold | Upper threshold |
| --- | ---: | ---: |
| `threshold_before` | 0.7000 | 0.9300 |
| Evidence: usable pairs from 7 nights | 280 (enough: 240) | 280 (enough: 240) |
| Curve intercept `a`, steepness `b` | -19.4104, 24.2073 | -21.4800, 25.6885 |
| Pull centre `b0` | 25.7618 | 26.1293 |
| Estimate | (-2.9444 + 19.4104) / 24.2073 = 0.6802 | (2.1972 + 21.4800) / 25.6885 = 0.9217 |
| Gap | 0.6802 - 0.7000 = -0.0198 | 0.9217 - 0.9300 = -0.0083 |
| Against the ignore range of 0.01 | beyond; the night before was -0.0118, also beyond on the same side, so 2 nights in a row | within |
| `held_because` | none | `within_ignore_range` |
| Move | -0.0198: out, so the step is 0.02, and the gap is smaller, so it is taken whole | 0 |
| `threshold_after` | 0.6802 | 0.9300 |

The lower threshold moves only now, on the second night it saw the gap, and by what the
evidence shows rather than by a full step. The upper threshold's gap is smaller than the
ignore range, so it stays exactly where it was and its estimate is still stored.

### Bound advice

Ordinary settlement and the
[offline replay](../../how-to/evaluate-content-similarity-judge.md#replay-bound-advice)
ask a different question from the learned move: how far could the lower score for
different events rise and the upper score for duplicate stories fall, given the
Judge's own evidence? Advice can also move a proposed bound outward if the evidence
contradicts the old assignment. No proposed score becomes a sampling center or a
publication decision. A measured gap can change only how the next eligible draw divides
its existing slots. The learned move above still applies its pair-count gate. Advice
uses these checks instead:

1. Start at the recorded lower sampling threshold. A saved upper reference must
   be the recorded Assembly merge floor; old rows have no such field and require
   a separately labelled replay reference. Never use the learned upper
   threshold as a historical Assembly floor. Open only named attempts in the
   configured UTC windows. Keep the newest reading of each canonical pair
   before filtering: a newer refusal, disagreement or incompatible reading
   cannot revive an earlier YES or NO. Use non-headline, two-order agreements
   under the same model, prompt, grammar, scorer, weight, policy and temperature.
   UNCLEAR does not count as either definitive answer.
2. Try the shortest configured trailing window first. It must have scores
   below and at or above the reference even after dropping any one group
   of articles linked by agreeing YES pairs. An unlinked article forms its
   own group. Dropping a group removes every pair touching it, including NO
   comparisons. Links can cross score slices; NO and UNCLEAR never create links.
3. Use the existing rising logistic fit on the full sample and again after
   dropping each group. Each fit needs both answers, a NO score below its
   configured crossing and a YES score above it. All crossings must place the
   change in the same direction beyond `ignore_range`. Starting from the
   existing score step (`draw.slice_width`), anchor the edges on the actual
   reference. Take the lowest legal upper edge at or above every crossing, and
   the highest legal lower edge at or below every crossing. Advice keeps the
   learned score limits and minimum gap, then checks candidates, next steps and
   combined bounds with the same exact-floor grid as preparation. The bands may
   touch, but each tail must be at least one configured thin slice wide. With a
   half-width of 0.06 and a thin slice of 0.01, an upper edge of 0.93 leaves
   exactly 0.01 for the tail; 0.95 would extend the band past 1.0 and is refused.
   An off-grid floor is valid if its exact geometry fits.
4. Walk the affected half-open score slices nearest to the reference first.
   Every slice a lower score would add to the duplicate range needs definitive
   YES and no NO; every slice a higher score would add to the different-event
   range needs definitive NO and no YES. Widening the undecided range needs
   evidence against the old assignment in each affected slice. Check these
   slices on the full sample and after removing each linked group. A missing,
   mixed or opposite slice stops the proposal, even when the remaining fit
   still agrees. Report the nearest failure across those checks; an omission
   that blocks an otherwise supported slice is `omission_unsupported_slice`.
   A separate bounded next step is only shown if it also clears the conservative
   crossing, score limits and slice checks. It is not a fallback.
5. Freeze the candidate and the affected slices. Count the proposal date once
   toward `nights_running_required`; an attempt on the same UTC digest date
   adds nothing. On the next consecutive digest, check the frozen slices with
   that attempt's own comparable verdicts, not the rolling fit rows. Exclude
   pairs touching any previously credited article or connected to it through
   agreeing YES links. If the bound's reference or target YES share changed,
   stop checking the frozen proposal and report `confirmation_reference_changed` or
   `confirmation_target_changed` against the current values. Do not refit a new
   candidate on a confirmation row. A skipped date, changed reading settings
   or a missing, mixed or opposite fresh slice also holds the bound.

Advice reports `checking` for a proposal still awaiting support,
`recommend` after the configured dates support that exact edge, or `hold`
with the reason and the nearest unresolved interval when it can identify one.
An estimate or a provisional step is not a recommendation. The input dates,
counts and recorded live moves make the comparison inspectable without giving
the offline replay anything to write. A recommendation shows that fresh answers from
the same Judge support that edge, not that anyone independently verified the events.

## What `threshold-history` stores

One row for each run, filed under the judged date and declared in
[threshold-row.ts](../../../packages/common-contracts/src/similarity-judge/threshold-row.ts).
A night that dealt pairs files a row even when none came back judged: the row says how
many runners reported and the thresholds hold if the fit found no evidence. A retry
can still see earlier verdicts in the fit even when it returned none itself. A night
with no draw rows and no judged rows files none, so a missing row is how a reader tells
a night nothing ran from one that ran and lost everything.

| Part | Columns |
| --- | --- |
| Identity and meaning | `date`, `run_id`, `scorer_model`, `cosine_weight`, `judge_model`, `judge_policy_version`, `config_versions` |
| Each threshold, once for `lower_` and once for `upper_` | `threshold_before`, `share_level`, `nights_used`, `usable_pairs_used`, `window_first_date`, `curve_intercept`, `curve_steepness`, `pull_centre`, `estimate`, `gap`, `nights_beyond_ignore_range`, `move_limited_by`, `held_because`, `threshold_after` |
| The runners | `runners_expected`, `runners_reported`, `pairs_dealt`, `pairs_valid`, `pairs_agreed`, `pairs_unreadable`, `pairs_refused`, `pairs_abandoned`, `disagreement_rate`, `unclear_rate`, `canary_answers`, `canary_reasons` |
| Attempt coverage | `sample_status`, `pairs_drawn`, `pairs_returned`, `slice_outcomes` |
| Draw provenance | `draw_sampling` |
| Optional Judge advice for a later draw | `judge_feedback` |
| Agreement at the reporting cutoff | `evaluated_cutoff`, `sample_tp`, `sample_fp`, `sample_fn`, `sample_tn`, `sample_precision`, `sample_recall`, `cutoff_brier_score`, `sample_f0_5` |
| Agreement at the learned upper bound before review | `upper_cutoff_sample_size`, `upper_cutoff_false_match_share`, `upper_cutoff_brier_score` |
| Ranked agreement | `sample_average_precision`, `sample_precision_at_recall_90`, `sample_recall_90_cutoff`, `sample_recall_at_recall_90_cutoff` |
| Agreement with the known-answer key | `canary_expectations`, `canary_kappa_pairs`, `canary_kappa` |
| Decision-stratum purity and recall | `decision_strata_outcomes`, `estimated_false_merge_rate`, `estimated_missed_merge_rate` (cell-weighted Hajek-stabilized Horvitz-Thompson estimates across merged and rejected candidate strata; null on unstratified historical rows) |
| Full-pool score drift | `score_pool_histogram`, `score_drift_baseline`, `score_drift_status`, `score_psi`, `score_wasserstein_distance`, `score_ks_distance` |
| Prior-fit agreement | `upper_fit_evidence`, `judge_probability_evidence`, `judge_probability_status`, `judge_probability_brier_score`, `judge_probability_baseline_brier_score`, `judge_probability_ece` |

- **The curve columns, `estimate` and `gap` are empty together** when no curve was
  fitted, and `window_first_date` is empty when no usable pair was near.
- **`move_limited_by` is one of** none, widening_step, narrowing_step, far_gap_step,
  lowest_allowed, highest_allowed and smallest_gap. **`held_because` is one of** none,
  not_enough_evidence, fit_failed, within_ignore_range and waiting_for_second_night. `none`
  means the threshold moved, or that nothing cut the move.
- **The runner columns are sums over the runners that reported.** A runner that never
  reported is in no sum, so the four endings still add up to `pairs_dealt` on a night that
  lost one, and `runners_reported` against `runners_expected` says it was lost. The two
  rates come from the summed counts and never from averaging the runners' own rates.
  `pairs_abandoned` includes both pairs left unstarted by the shard deadline and pairs
  that timed out during inference. The runner report keeps its timeout count and decode
  clocks as scratch instrument readings; settlement no longer copies them to this ledger.
  A timed-out pair contributes time, but no verdict row, refusal or rate observation.
  `canary_answers` holds the known-answer pairs' answers as one compact JSON text keyed by
  pair id, for example `{"same-1":["YES","YES",null,null,812,2]}`: the answer in
  file order, the answer swapped, the two first-token margins, the file-order call's prompt
  tokens and the runner index, with null for a reading that was refused or missing. An id
  that is absent was never judged. It is empty, which means no known-answer pair was judged,
  and is never an empty object. Current chat readings leave both margin slots
  null even when both orders agree; historical readings keep their recorded margins.
  For one pair the file-order prompt token count is the same on every runner and every night
  until the prompt, the chat template or the tokenizer moves, so a change in it is the sign.
- **Sample coverage follows the attempt, not the fit window or runner reports.** Each
  drawn slice keeps its pool, draw count and returned outcomes: agreed YES, NO or UNCLEAR,
  split readings, and refused readings. Drawn minus returned includes missing rows and
  can be the whole slice. Unreadable and abandoned are runner totals, not additional
  slice outcomes. A nonempty batch declined by the ledger is `not_filed`, not zero
  returns. If the draw and this attempt's filed rows cannot be joined, the row says
  `draw_mismatch` and the log names why; the return counts and scores stay empty.
- **The cutoff and ranking readings measure agreement, not accuracy.** Only pairs with
  two YES answers or two NO answers count, once each and with both tails included. A
  score equal to the cutoff predicts YES. Hard-decision Brier is the share of these
  binary decisions that differ from the judge. The learned upper bound's wrong-match
  share divides its disagreeing YES predictions by all its YES predictions, always at
  `upper_threshold_before`, even when sampling used a different score. F0.5 gives
  precision more weight than recall. Average precision and precision at 90% recall
  take whole groups of equal scores, without interpolation.
  A reading without a denominator stays empty. None of these readings moves a threshold
  or changes the [publication rule](autotune-content-similarity.md).
- **Known-answer agreement uses the frozen key.** `canary_expectations` records the
  committed expected answers by id. `canary_kappa_pairs` counts keys with two valid,
  agreeing readings. The three-class Cohen's kappa subtracts chance agreement from
  observed agreement and scales by the possible agreement beyond chance. It is empty
  if any key is missing, refused or split, or if chance agreement is already one. The
  original answers stay as reported, and the controls do not measure live accuracy.
- **Score drift compares full pools without judge answers.** For each earlier digest date
  inside the lookback, take its newest earlier Council run, excluding repairs by the current
  run. Keep the newest configured number of dates with the same stamp and bin edges and a
  nonempty pool. Packed dates use the ledger's packed record until the gardener repacks
  them. Pool the selected counts so each pair on a digest date has equal weight; save the
  dates, run IDs and canonical histogram digests in `score_drift_baseline`.
  PSI floors and renormalizes each pool's shares before comparing them. Binned KS uses the
  largest cumulative share gap at a bin edge; binned Wasserstein uses the distance between
  bin midpoints weighted by those gaps. There is no KS significance test. A missing
  histogram (`no_histogram`), an empty pool (`empty_pool`), or too few comparable days
  (`insufficient_baseline`) leaves the distances empty. A `measured` comparison of
  matching shares gives real zeroes. The readings do not affect thresholds, publication
  or job gates.
- **Prior-fit agreement tests the fitted YES probabilities on new pairs.** The upper
  curve keeps the exact training keys, observed score bounds, YES count, and recorded
  judge and scorer settings. A missed fit, unknown or mixed training settings, or more
  keys than the cap leaves that proof empty; the curve and threshold are unchanged.
  The comparison uses the exact attempt's recorded settings and takes the newest
  compatible fit in the draw lookback, with both an earlier digest and an earlier
  Council run. It reads the same bounded history as drift, including its packed view.
  The reference names the source and hashes its canonical proof and coefficients.
  It does not go farther back if that fit has no eligible new pairs.
- **The cohort excludes training keys, even if they returned at a different score.**
  Only two valid agreeing answers within the source's inclusive score bounds count,
  unweighted. YES counts as one; NO and UNCLEAR count as zero, the same target as
  the fit. Brier is the mean squared probability error, either for the saved curve or
  for a constant equal to the source's training YES share, on the same pairs. Expected
  calibration error (ECE) sums each equal-width probability bin's absolute gap
  between mean probability and YES share, weighted by its sample share. An interior
  edge belongs to the higher bin and 1 to the last. `no_reference_fit` has no source;
  `no_eligible_pairs` keeps the source and zero pairs but no scores. This measures
  agreement with the judge, not human accuracy or independence from other fitted nights.
  It never changes a draw, a threshold, a published group or a job gate.
- **Derived figures are checked when the row is read:** `gap` is
  `estimate - threshold_before` within one millionth. Held decisions are
  validated from the before and after thresholds.

The column table excludes the retired tail totals, move deltas, pull spreads,
runner timeout and decode-clock copies, and merge-floor support. Both native
readers remove only those named historical keys before strict validation;
unrecognized keys still fail. Older stored files remain readable without a
rewrite. Fits still use the configured pull spread, and runner reports retain
their own timeout count and decode clocks.

The [Judgement Console](console.md#judgement-draws-the-nightly-judge-record)
draws the packed sample coverage, selected draw histogram, answers by drawn range,
and full-pool PSI.
Select a digest to see the cutoff comparisons, drift baseline, prior-fit
calibration and known-answer results from its newest recorded Council run and
attempt. A digest can have calibration or known-answer results without a PSI
measurement. The diagnostics describe agreement with the judge and changes in
the input mix; they neither measure human accuracy nor change published groups.

### Saved draw and feedback

The [schema guide](../contracts/schemas.md#recursive-ledger-types) declares the
compact fields. Preparation writes one `.draw-sampling.json` beside the ready
`.merge-floor.csv`: the exact UTC digest, Council run and attempt, floor, raw lower
threshold and grid anchor, configured half-width and budget, and all realized slice
intervals including empty or unfunded ones. The same grid feeds selection. The Council
checks the size and SHA-256 of both files and binds its receipt to the invocation and
build revision. There is no sidecar for a header-only draw that has no work.

Settlement opens only the declared paths. A ready `.merge-floor.csv` without the
declaration, a changed or unreadable file, or a declaration for the wrong invocation
is refused. Before filing pair verdicts, settlement checks the complete original CSV:
each row names the exact raw centers, falls into its declared half-open slice and
agrees with that slice's original draw count. Every return must match an original
pair, score, shard, slice, counts and sampling references. Missing returns are
allowed but cannot replace the original draw. Review checks the recorded lower
threshold against the learned prior before filing the threshold row. It stores the
verified declaration as `draw_sampling` rather than rebuilding the grid or rereading
the Assembly floor.

Only a receipt for the legacy `.csv` task without a sampling declaration uses the
old two-learned-threshold check. Its saved `*_threshold_before` values identify the
historical sampling references, not an Assembly floor. An unlisted file at the
right address cannot make a new draw valid, and an older draw does not acquire a floor
from current settings.

#### From settlement to the next preparation

**Producer.** After filing, review writes `judge_feedback` for a verified ready draw.
The lower reference is the declaration's raw lower threshold, not its grid anchor.
The upper reference is the declaration's exact merge floor, not the learned upper
threshold or a reread of Assembly settings. Each bound uses its configured YES-share
target. The current batch is the exact filed return, including partial returns and
disagreements, not another attempt of this digest. A legacy task has no advice;
a no-work receipt writes no row. A ready draw with no usable reading identity records
a hold without an interval rather than borrowing a stamp or verdict from another run.

**Receipt and replay.** Holds name their reason and the evidence attempts; a measured
gap records its half-open score range and the bucket containing its midpoint in the
verified grid. A proposal keeps its candidate, affected intervals and ordered
discovery and confirmation attempts. Discovery ends at the proposal attempt and
includes every batch in the selected trailing window, even rows too far from the
reference, rows with incompatible readings, and rows that displaced older pairs.
A later confirmation uses only its own comparable new answers in the frozen slices;
named earlier inputs recover the exclusions, not additional fresh evidence. When
a digest is retried, its latest settlement takes precedence over yesterday's. A retry
that still matches the original evidence does not replace or count as a second
confirmation. Review checks that digest's raw writes too, since a quiet packed day
may have been repaired since packing.

**Evidence identity.** Before continuing a frozen check, review opens only the
named dates still in its declared verdict window, preferring the exact raw attempt
and accepting compact data only for the same identity. The SHA-256 is over
canonical typed JSON: ordered batches identified by UTC digest, run and attempt;
pair identity and address keys, shard, score, headline flag, both verdicts and
agreement, and the reading stamp and temperature. Order within a batch is by pair
key, independent of file layout. It also binds the bound, both raw references,
configured target, candidate, affected intervals, advice settings and the exact
fit pull used on discovery. That pull comes from the proposal attempt's
`*_pull_centre`, not a newly computed median from later fit history. The legacy
count gate is not an advice input. Parquet bytes, token diagnostics and stored
article-key lists are not part of the proof. A later write at the same identity
can change the proof; equivalent compact rows can still verify. The
[chronology check](../contracts/schemas.md#recursive-ledger-types) refuses future
inputs. Missing, changed, unreadable, expired or incompatible evidence holds the
bound without reusing its old gap. A genuinely checked but unsupported fresh slice
can record a new gap. Older history remains subject to ordinary ledger retention.

**Consumer.** Preparation reads only the latest settled prior digest in
`draw.thresholds_lookback_days` through the usual ledger door. It checks both
references, the matching bound's target, the reading stamp and temperature and that
the gap belongs to that settlement. It does not search older rows when the latest
is missing, malformed, incompatible or has no gap. It never uses a candidate score.
After the ordinary allocation, including any taper, map the gap to a
populated, funded slice with positive overlap in the same bucket. Choose the closest
slice midpoint to the bound's reference, then the lower score on a tie. Give it
slots from the farthest non-target slices in that bucket, keeping the tapered
upper band's reserve or at least one per other populated donor. Stop at the target's
pool size or existing per-slice cap. Bucket totals, the total draw, hash order and shard rules are
unchanged. The committed budget still allows at most 150 drawn pairs (normally
two orders per pair, plus the same existing known-answer checks). A gap with
no eligible target or no movable slots leaves baseline allocation and a named
reason in the planning log. The authenticated `feedback_source` is present
only when allocation changed; settlement copies it from the declaration, not
from a later lookup.

**Rollback.** Reverting the feedback writer and consumer restores ordinary
allocation with the configured tapers. The existing readers keep saved advice and draw
declarations as history. Do not edit historical receipts, reset learned thresholds
or change the Assembly floor to roll back sampling advice. Assembly reads neither
feedback nor recommendations.

## Which nights the judge is behind on

The judge names a night when `pair-verdicts` holds no row for it. The council hands it a
window of tonight and a few earlier nights, so the read is the same few days on the
thousandth night as on the third. Any one row settles a night: a night that lost a
runner is not named again, because a repeat judges the whole night over. A night the
gardener recorded as quiet and the judge has repaired since counts as filed too, because
the read opens each window day's raw files as well as the compact index. A night that
drew nothing files no row, so it stays named until it leaves the window. A judge that
has filed nothing is behind on every night of its window (7 at the committed council
settings), and the council's repair budget lets one older night through a night, newest
first. So a night that drew nothing can take that slot while an older night the judge
lost waits, and the older night can leave the window first.

## Settings

The numbers live in
[config/judges/content-similarity-judge.json](../../../config/judges/content-similarity-judge.json),
declared and checked by
[the TypeScript settings contract](../../../services/content-similarity-judge/src/declare-similarity-settings.ts),
and changed only by an edit that sets the file's `version` to the UTC date of the
edit. Edits on the same UTC day share a revision date. The `draw` defaults are labelled
estimates: a replay of the eight nights from
2026-11-09 to 2026-11-16 showed each one spends its whole budget of 150, and only real
nights show how much evidence each threshold needs. The original `thresholds` settings
beyond the starts came from a simulation over the replayed pools of those nights, when
nothing below 0.88 had been judged.

Preparation, shard execution and review use the same settings and canary
declarations. Their JSON Schemas are produced on demand with `z.toJSONSchema`.
The runner report likewise has one TypeScript declaration, with its unchanged
`2026-12-10` stamp. The two ledger contracts are shared TypeScript declarations
and the only row and publication column source: the TypeScript writer files the
rows and the Gardener compacts them
([persistence.md](../contracts/persistence.md#the-door)).

| Key | Default | What it sets |
| --- | ---: | --- |
| `draw.pair_budget` | 150 | Maximum live pairs a night. Sparse nights may draw fewer. The judge refuses a full budget its shards cannot finish inside the council's window |
| `draw.slice_width` | 0.01 | Thin slice width, spacing of the lower grid and the floor-relative upper grid, and the minimum width of either tail |
| `draw.thin_band_half_width` | 0.06 | Half-width either side of each sampling center, a whole number of thin slices |
| `draw.coarse_slice_width` | 0.04 | Coarse slice width, a whole number of thin slices |
| `draw.bucket_weights` | 3, 18, 10, 114, 5 | Relative weights for `fully_dissimilar`, `lower_thin`, `middle_coarse`, `upper_thin` and `fully_similar` |
| `draw.lower_slice_edge_ratio` | 0.25 (even split if omitted or null) | Lower band's edge weight relative to its center, greater than zero and at most one; changes no bucket's budget |
| `draw.upper_slice_edge_ratio` | 0.25 (even split if omitted or null) | Upper band's edge weight relative to the exact Assembly floor, greater than zero and at most one; changes no bucket's budget |
| `draw.slice_overflow_factor` | 1.5 | Multiplier on each bucket's average per-slice share (`ceil((B / k) * factor)`) capping sibling absorption inside a bucket |
| `draw.min_pairs_per_slice` | 3 | Target minimum planned pairs per slice in funded multi-slice buckets; smaller budgets coarsen slice steps while retaining the centers as edges when two slices fit |
| `draw.thresholds_lookback_days` | 14 | How old the newest threshold-history row may be |
| `request_timeout_minutes` | 30 (preset if omitted) | Wait per chat inference POST, bounded further by the shard deadline |
| `diagnostics.cutoff` | 0.87 | Score compared with the sampled judge answers; does not change the draw or publication |
| `diagnostics.score_bins` | 40 | Equal-width bins over the full pre-draw score pool |
| `diagnostics.score_baseline_days`, `diagnostics.score_baseline_lookback_days` | 7, 28 | Comparable digest dates required for drift, and the most earlier days considered |
| `diagnostics.score_psi_share_floor` | 0.000001 | Minimum bin share before renormalizing for PSI only |
| `diagnostics.probability_bins` | 10 | Equal-width probability bins for ECE |
| `diagnostics.fit_pair_limit` | 1050 | Most keys kept in an exact upper fit proof; larger fits are still used normally |
| `thresholds.lower_start`, `thresholds.upper_start` | 0.70, 0.93 | The learned thresholds when no recent row sets them; only the lower is a sampling reference |
| `thresholds.lower_share_level`, `thresholds.upper_share_level` | 0.25, 0.90 | The fitted same-event shares at the lower and upper thresholds; neither is a draw weight or the publication floor |
| `thresholds.window_nights`, `thresholds.max_window_nights` | 7, 14 | Minimum and maximum UTC nights of `pair-verdicts` the adaptive evidence window uses, including the reviewed digest's date (when `max_window_nights` is null, fixed at `window_nights`) |
| `thresholds.near_threshold_width` | 0.06 | How far either side of a learned threshold or recorded floor a non-headline pair may score and still be evidence for it |
| `thresholds.minimum_usable_pairs` | 240 | The fewest usable pairs near a threshold a night may act on |
| `thresholds.ignore_range` | 0.01 | A gap this small or smaller is not acted on |
| `thresholds.nights_running_required` | 2 | Nights in a row a gap must stand before a threshold moves |
| `thresholds.widening_step`, `thresholds.narrowing_step` | 0.02, 0.01 | The most a threshold moves in a night, out and in |
| `thresholds.far_gap`, `thresholds.far_gap_step` | 0.04, 0.02 | A gap over the first takes the second, in either direction |
| `thresholds.lowest_lower_threshold`, `thresholds.highest_upper_threshold` | 0.50, 0.99 | The furthest each threshold may go |
| `thresholds.smallest_gap` | 0.12 | Minimum spacing for inward moves; at least twice `draw.thin_band_half_width`. The learned lower is limited by both the learned upper and the prepared floor |
| `thresholds.pull_start_steepness`, `thresholds.pull_spread` | 24.6, 8.0 | Where the curve's steepness is pulled until history exists, and how loosely |
| `thresholds.pull_window_nights`, `thresholds.pull_minimum_nights` | 28, 7 | The nights of steepness the pull centre is the median of, and the fewest it needs |

The file is refused when its settings contradict each other, because a draw cut from them
would fail every night. The lower share level must be below the upper; `max_window_nights`
must be at least `window_nights` when set; the pull needs no
more nights than its window holds; the far gap must be above the ignore range and its step
no smaller than either near step; each limit must leave the draw room for a thin slice of
the lightly sampled end beyond it; the smallest gap must be at least twice
`draw.thin_band_half_width`; and the starts must sit inside the limits and at least the
smallest gap apart. These Judge settings are checked on load; fitting both bands to
the actual Assembly floor and learned lower is a separate check at preparation.

The known-answer pairs have a file of their own,
[config/judges/content-similarity-canaries.json](../../../config/judges/content-similarity-canaries.json),
with its own `version`, bumped by the same rule, and `config_versions` on every row of a night
names both files. It holds no tunable number. The list limits and metadata rules are
under [the known-answer pairs](#the-known-answer-pairs).

## What to read after the first nights

On the first ordinary scheduled Council attempt after a sampling change, open
`council-selection-<anchor-date>` from the planning job. For the reviewed UTC digest,
read `runs/<run-id>/<attempt>/<digest>/preparation/content-similarity-judge/receipt.json`
and follow its declared CSV and `.draw-sampling.json`. Match the recorded floor to
the selected recipe's `policy.floor_min` at the receipt's build revision. Check the realized
upper endpoints against the saved half-width and the number of CSV rows against
the drawn slice counts. Then read that digest, run and attempt in the
`state/raw/content-similarity-judge/threshold-history/` ledger partition or its
packed exact-attempt detail. Compare `draw_sampling` and `slice_outcomes`
with the original draw and the returns carried by that attempt's shards.
If preparation was refused,
read the geometry error in the planning job; do not dispatch a writing run to test it.

For the first scheduled attempt built with feedback, also read the saved
`judge_feedback` for that same invocation. Check each status and hold reason against
its own batch, not a retry's; check the two references against `draw_sampling` and
the targets against the checked-out Judge settings. A hold, or a proposal still
checking, is an expected result. The first draw can have no `feedback_source` if
the prior digest was settled before the writer was enabled. On the first later
eligible draw with a saved gap, compare the planning log, declared source attempt
and selected slice counts. If the hint is applied, the bucket totals remain those
of the regular allocation on that pool; if it is not, read the named reason.
Compare the two prepares against the same pool, not counts from different pools.
Record the UTC digest, run and attempt, named source or reason, and the total drawn
against the configured cap. No extra inference or dispatch is needed to observe this.

The first real nights settle the `draw` settings, which rest on one replay of eight nights,
and the `thresholds` settings, which rest on a simulation. The table names each
observation and when to take it. Advice and follow-up sampling run on their own;
changing a setting still takes an edit that bumps its file's `version`
([settings](#settings)).

| When | What to read | If it is wrong |
| --- | --- | --- |
| First council run | The night's draw rows carry the slice columns, `pair-verdicts` holds the night's rows each with a `sampling_chance`, and `threshold-history` holds the night's row | The stage that writes the first missing item did not run: the pick writes the draw rows, the filing `pair-verdicts`, the review `threshold-history` |
| First ordinary settlement with sample readings | Read the named `threshold-history` partition while the draw and verdict artifacts are available. Match the run and attempt, count the draw and returned rows, close each drawn slice, and compare the four agreement counts at `evaluated_cutoff`. | Inspect which attempt's draw and verdict rows were filed. A mismatch does not warrant rerunning the pipeline as a merge check. |
| First ordinary settlement with a pool histogram | Match the histogram count to the picker's `available` count, not to the draw. Until the baseline fills there are no distances. Once it fills, check the saved earlier dates, runs and histogram digests against the configured number of comparable pools. | Check the declaration and scoring stamp. Missing comparators do not warrant a production rerun or backfill. |
| First ordinary settlement with a comparable prior fit | Check that the reference names an earlier digest and earlier Council run. Before a fit with exact keys is retained, no reference is expected. | Check the stored training settings, keys and support against the current attempt. Do not reconstruct an old fit or rerun the judge. |
| First council run | Every drawn pair names at least one item of the night's published day | Inspect the [pair draw policy](../../../services/cluster-stories/src/draw-story-pairs.ts); do not expand the draw to earlier-only pairs |
| First council run | `canary_answers` on the night's `threshold-history` row holds each configured id once, and a lost runner's ids are absent. Read each answer against its expected one | A wrong answer may point at the model, runtime, prompt, grammar or label. Nothing holds or re-runs the night, so a person reads it. For a missing id when every runner reported, check the runner log for an error or deadline ([the check](#the-known-answer-pairs)) |
| First council run | Older nights with no `pair-verdicts` row are named one a night, newest first, until the 7-night window has slid past the rest | A night that has rows and is named again is a fault in the scheduler's read ([which nights](#which-nights-the-judge-is-behind-on)) |
| First gardener run | Three compaction tasks for this judge: `pair-verdicts`, `threshold-history` and `holdout-pairs` | A ledger missing from the list is never packed: its compaction declaration or its name in the gardener's task list is missing ([adding a ledger](../contracts/ledger-registry.md#onboarding-and-offboarding)) |
| First 7 real nights | Per threshold, whether `usable_pairs_used` reached `minimum_usable_pairs` (240), and where `estimate` sits against the configured start (0.70 and 0.93) | Short of 240: raise `draw.pair_budget` (the guard has [room](#the-known-answer-pairs)) or reweight `draw.bucket_weights`. Far from its start: nothing to edit, because the threshold walks to the estimate and a start is read only while no row is in the last 14 days. A `thresholds` setting the rows contradict is re-derived from them |
| First week after a lower target change | The YES share in the lightly sampled lower tail, the score span of the lower fit and its usable support | Read these together before changing the target again. A YES in the sampled tail is a reason to inspect the pairs, not a measured error rate or a command to move the line |
| First 14 real nights | Per threshold, the nights held as `fit_failed` with `usable_pairs_used` of at least 240 | Three in a row on one threshold: the window cannot place it, so price a rule ([why none is added](#design-rationale)) |
| First 14 real nights | Nights that have pair rows and no history row | Each is a failed review: it is not named again, and the next night follows the newest earlier row. The collecting job's log has the error |
| First 14 real nights | By `run_id`, the share of a night's pair rows that a later run filed again for the same night. It was 24 percent over the old design's 14 nights | Above 10 percent: build a re-run that judges only what it lacks ([why not yet](#design-rationale)) |
| First 14 real nights | Moves that a later night takes back (false moves) | None in 14 nights: set `nights_running_required` to 1, so a move waits one night less ([why 2](#design-rationale)) |

## What this design leaves out, and what would bring each in

Each is left out on purpose. None is a gap to fill unasked.

| Left out | What leaving it out costs | What would bring it in |
| --- | --- | --- |
| Using a judge threshold to decide what publishes | The site groups stories at its [separate configured floor](autotune-content-similarity.md#the-score-and-the-figure-veto) while the judge tracks the evidence, so the two can disagree | A request naming which threshold the site follows and which mistake costs more, merging two stories or publishing a duplicate; then a plan |
| A trend of threshold moves or known-answer results | Read the full threshold history and known-answer records in Data explorer. [Judgement](console.md#judgement-draws-the-nightly-judge-record) shows known-answer results for the selected digest. | A request naming the question a trend would answer; then a design consult |
| Remembering judged pairs from earlier nights | A pair drawn again is judged again | Count repeats by `pair_key` and compatible meaning stamp over a named span of `pair-verdicts` before adding another lookup |
| Re-measuring the seconds a pair is budgeted at (`SECONDS_A_JUDGED_PAIR`) | The [fit check](#the-known-answer-pairs) uses a fixed planning constant in [`prepare-similarity.ts`](../../../services/content-similarity-judge/src/prepare-similarity.ts) rather than live per-model timings | Read recent `decode_seconds` from `pair-verdicts` and `task-performance` ([pipeline-cost.md](../../reference/pipeline-cost.md#what-a-work-shard-costs)) |
| Dating the other config files | A night's rows name the judge's own two files and no other tuning | A plan that gives every config file a `version` and a bump rule ([the rule so far](../../concepts/config.md#judge-config-files-carry-a-revision-date)) |

Three more are stated with their reasons under [Design rationale](#design-rationale): reacting
to a wrong known answer, accuracy evidence from people, and a re-run that judges only what it
lacks.

## Design rationale

### The scorer slug names only what scores or admits a pair

The slug used to hash the whole cluster recipe and encoder preset files. Between
2026-12-15 and 2026-12-25 three edits that changed no score - a merge rule, a retired
verifier and a runtime floor - each restarted the thresholds, prior fit and drift
baseline, so no threshold ever gathered its evidence. Hashing only the named inputs keeps
that history through such edits. The cost is that a new input to the score has to be added
to `identifyClusterScore`, or evidence scored differently is pooled.

### What counts as the same event, and the worked examples

A reaction, a later update, or another moment of the same match or race is the same event,
because a reader takes it as one story. A new action such as an arrest or a lawsuit is a
different event, because it is fresh news. Two summaries that share only something one of
them mentions in passing, such as after "Separately" or in a round-up, are different
events, or a multi-story summary would pull unrelated stories together. A small model
answers YES when one side leaves out a name and every other detail matches, so a missing
who, where or which time, for a common kind of event, is UNCLEAR.

The prompt shows worked examples of these rules, none taken from the known-answer set.
The rejected wording said the main event is what a summary opens with: it read two reports
of one Test match, and two of one yacht race, as different events. The judge still often
answers YES to a side mention in one order or both, and the known-answer pairs keep that
visible ([readings](../../reference/benchmarks/what-the-similarity-judge-answers-across-runners.md)).
Changing the prompt restarts the verdict history, because its digest is part of what makes
verdicts comparable.

### Read-compatible model notes

The default-off request can populate the existing nullable note cells.
`verdict_reason` and `verdict_swapped_reason` belong to the corresponding NO or
UNCLEAR reading; YES and missing readings require null. Runner reports and
`threshold-history` accept `canary_reasons` as canonical compact JSON text:
`{"different-1":["Different event.",null]}`. Each ID must exist in that row's
answers, and a non-null note must correspond to a NO or UNCLEAR in the same
order. The answer remains exactly six cells; neither margin cell is reused.
Old rows default missing notes to null and historical files are not rewritten.

The [reason contract](../contracts/schemas.md#similarity-reason-compatibility)
defines fixed input safety ceilings and the printable ASCII charset. Its 1,024
characters per note is not a generation target: the configurable
`judge.explanation.max_chars` bounds actual decoding and must fit within that
ceiling. Revalidating historical notes against a changed operational setting
would unnecessarily make old rows unreadable. The separate JSON column avoids
a positional-format migration; no extra ledger or join is needed.

Notes remain untrusted display-only text, never fit evidence, prompt input,
shell arguments, paths or fetch URLs. The Judgement canary detail shows each
stored NO or UNCLEAR note under its recorded order, labelled
"model note, unchecked", as escaped plain text without markup or auto-linking.
Its existing history query includes the note column; no additional query is
made. Absent, null or empty note cells leave the answers unchanged. Unreadable
notes are omitted without hiding valid answers or other usable notes.
Reason generation and canary-note collection stay off until the setting is
enabled after the live comparison. Console rendering is independent.
The collector retains an answer and its notes from the same first retained
runner in part-index order. A later duplicate cannot replace or backfill
that runner's missing notes.

The chat route keeps template rendering and thought closure in the server that
has the model's tokenizer. The caller retains the useful controls: a configured
reasoning budget with answer room, a constrained answer and strict finish and
object checks. The pinned server composes reasoning with JSON response schemas,
whereas a bare word grammar constrains thought too and can prevent its closing
token. The grammar identity hashes the canonical JSON answer schema, not a raw
word grammar. Retiring native token-position proof also retires its diagnostic;
an unavailable measurement is not replaced with a different measurement under
the same name. The new policy stamp excludes historical native readings from
chat threshold fitting without rewriting their ledger rows.
Previously followed threshold values remain the starting positions; curve
steepness history and consecutive-night gaps must match the current model and
reading policy before they can influence a new fit or move.

Historical draws retain their original recipe identity and are not reassigned
to the current recipe when the draw threshold changes.

**The judge owns how long it waits for inference.** Qwen started normally but a
completion exceeded the preset's 22.1-minute read timeout. The judge allows 30
minutes per inference request without changing the shared preset, startup probes,
or [Council's job deadline](llm-council.md#design-rationale-the-preamble-is-a-clock-not-a-bigger-bound).
Both readings are required for a verdict, so a request timeout cannot turn a partial
answer into evidence. Even if every pair on a shard times out, the shard leaves a
header-only verdict file and a runner report for settlement. Other transport failures
on drawn pairs still stop the shard.

**Slices, because the judge's answer changes where it is read.** A single sample of the
night would spend most of its pairs far below the lower threshold, where the answer is
almost always NO and tells nothing. Cutting the range into slices lets the draw spend
its pairs where the answer is mixed, and the sampling chance lets the lightly sampled
rest still count for what it holds.

**No cross-bucket padding, relative per-slice caps, and budget-driven coarsening.**
Reassigning unspent pairs from sparse upper or middle buckets into `lower_thin` spent
model time padding already-dense lower scores just to hit `draw.pair_budget`, while
hardcoded minimum and maximum counts on the ends failed to scale when `draw.pair_budget`
moved. Sharing the bucket budgets between the grid and allocator, leaving unspent
bucket capacity unused, capping each slice at `ceil((B / k) * draw.slice_overflow_factor)`,
and auto-coarsening funded
multi-slice buckets from `draw.min_pairs_per_slice` make every ceiling and slice count
scale from config with no fixed pair floor or crash at small budgets.

**Tapering moves draws toward an anchor without enlarging the draw.** The lower taper
follows the learned lower grid anchor; the optional upper taper follows the exact
Assembly floor. They share the [linear weighting rule](#how-many-pairs-each-slice-gives),
and both use the same relative edge weight in the committed config. Their settings
and budgets stay independent. The upper reserve protects drawn coverage, not usable
verdicts. Compare usable judgments just below and above the floor with the even
split at the same budget, and check support near the learned upper threshold and in
the slices required by [bound advice](#bound-advice). Removing the upper ratio
restores the even split without changing the lower taper or old draw records.

**Keep advice and sampling separate from a decision about publication.** A repeatable
Judge can identify an unsupported interval even when there are too few verdicts to
move a learned threshold. Spending existing draws on that interval can clarify it
without paying for more readings. Confirming a proposed edge against new linked-group
exclusions reduces repetition but cannot establish whether the Judge is right. Saving
the exact recipe and attempts allows a later settlement to decline a check that it
cannot reproduce. The safe fallback is the ordinary draw, not the last promising
score and not a different set of verdicts.

**The upper band measures the score at which Assembly acts.** Rounding its center to
the old grid would move observations away from a real publication decision whenever
the floor falls between those lines. The floor is the upper origin and the lower
band stays on its own grid. The coarse middle can shorten its last slice or disappear,
so neither band needs to move. A complete partition with room at each end is a
preparation requirement: changing a band to avoid a refusal would give the collector
a different experiment from the one requested.

**Upper-first budget weighting and a bounded adaptive evidence window.**
The draw spends 76 percent of its planned budget near the Assembly floor and 12 percent
near the lower threshold (`3 / 18 / 10 / 114 / 5` across all five buckets). Over the 14
nights to 2026-12-26 none of 742 judged pairs below 0.79 was read YES, so more draws
there add little, while verdicts near the floor vary. The upper coverage follows the
publication question, not the learned upper estimate. At 18 a night the lower band holds
at most 252 drawn pairs over the 14-night cap, only just above the 240 usable pairs a fit
needs. The near-floor count and each learned fit
can expand backward day by day to the [configured cap](#settings) and can still be
short on a sparse night. Stopping depends on usable count, not the balance of YES
and non-YES answers, and uses the same bounded ledger input (Guardrail #12).

**Identical-headline overrides stay out of cosine fits.** A shared headline scores 1.0
outright regardless of its cosine, so pooling headline-matched rows into `evidenceNear`
(`services/content-similarity-judge/src/select-threshold-evidence.ts`)
would pin the upper logistic curve artificially near 1.0 whenever `upper` approaches 0.94
or higher. Leaving them out of `evidenceNear` keeps the logistic curve purely
about cosine similarity while headline matches are still judged and reported in
`fully_similar` diagnostics.

**The chance is worked out when the night is filed.** A draw cannot know which pairs will
agree, and a count taken from what was dealt would credit a lost runner's pairs as usable.
Usable over available is true of the rows that exist.

**A partly judged night is filed, not held.** The chance already absorbs a lost runner,
and holding the night back would delete the evidence of the units that did run to record
the one that did not. A foreign row or a return that changes its score, slice or
sampling center is not a lost return: filing it would skew its slice's chance, so
the collecting job refuses it.

**A re-run judges the whole night again, and a re-run that judges only what it lacks is not
built.** A second run of a night draws the same pairs and puts all of them to the judge
again, along with the configured known-answer pairs. The thresholds are not harmed,
because the evidence counts each pair once, by its newest row; what a re-run costs is
model time.
Resuming would save the share of a night's rows that a later run files again. That share was
24 percent over the old design's 14 nights, at a budget of 200 pairs, and the budget is now
150. It is measured from `pair-verdicts` by `run_id`, and resuming is built when the share is
above 10 percent.

**The deal and the file are ordered apart.** One order cannot serve both failures: a deal
by the hash can leave a small slice entirely on one runner, and a file by the hash puts
the small slices at its end.

**The shards are CI jobs, not processes on one runner.** The runner is 2 physical cores
behind 4 logical CPUs, and one `llama-server` on the configured weights plus the shard's
own processes held at most 10.04 to 11.62 GiB at once, 64 to 74 percent of the runner's 15.61 GiB
(measured 2026-11-16 over the eight digest work shards of run 2026-11-16-43901478491;
[model-file.md](../../concepts/config/model-file.md) has how the server uses memory). The
shards also commit nothing: one job downloads every shard's verdicts and makes one push, so
there is no merge driver to trust, no union stacking to census afterwards, and no shard that
can die having pushed half its rows.

**The runners' readings are summed onto the night's row.** The totals are the night's,
not the runner's, so the review folds them into one row a night, and a reading stays a
scratch file shipped between jobs and never a ledger of its own.

**One curve for each threshold, pooled over a rolling window.** One night's
pairs near a threshold are too few to place it. In a simulation over the replayed nights, a
single night's estimate was off by more than 0.02 on about a third of nights (32 percent at
the lower threshold and 28 at the upper), and a seven-night pool on 6 and 2 percent. These
are estimates from replayed pools and not measurements of the real judge. The shorter
cap excludes older verdicts so the fit reflects more recent answers. A thin window may
therefore hold its threshold more often. This cap applies to pair verdicts, not the
separate history of fitted curve steepness.

**Weights stay out of the curve.** A pair's chance depends on its score alone, so the
curve needs none. In a simulation over the same replayed pools, the share of
lower-threshold estimates off by more than 0.02 rose from 4 percent to 42 percent with
weights, and to 8 percent with weights capped at three times the median.

**The curve is pulled on its steepness and free in its intercept.** A fit to a few hundred
pairs can trade steepness against position along a long, narrow ridge, so a night of thin
evidence could move a threshold by tilting the curve. Holding the steepness near its
recent median leaves the curve free to shift, which is the only move the evidence is there
to show.

**The curve is fitted by this repository's own code, because the library that has a fit is
not installed.** `scikit-learn` and `scipy` are in the development extra only, so using
either in a night's run would put a new dependency in the default install. `scikit-learn`'s
logistic regression also pulls the steepness toward zero, where this fit pulls it toward its
recent median. Two parameters and at most 1,050 points (150 pairs a night over 7 nights)
need no library: Newton's method with the step halved takes at most 50 steps.

**Out is fast and in is slow.** A threshold sitting too far inside the doubtful range
leaves wrong answers in a bucket the draw barely checks, while one sitting too far out
only spends some pairs on near-certain ones. The merge line that decides what publishes is
a fixed value a person sets and is not touched here. Outward moves take `widening_step`
(0.02), inward moves take `narrowing_step` (0.01), and gaps larger than `far_gap` (0.04)
take `far_gap_step` (0.02) in either direction so a poorly placed start converges quickly
while steady-state inward drift stays half the outward step.

**A limit only shortens a move.** A setting can change under a standing threshold, such as
a lowest score raised above where the lower threshold already stands. A limit that jumped
the threshold to it would be a move nobody asked for, so the threshold stays where it is,
cannot go further that way, and can still come in by a step.

**A gap must stand two nights before a threshold moves.** One night's gap can be noise. In a
simulation of steady nights, asking for a second night cut false moves from 17 to 14 in every
100 nights, which is 3 fewer for a delay of one night on every real move. It stays at 2 until
real nights show whether that gain exists: if the first 14 show no false moves,
`nights_running_required` goes to 1.

**The previous night counts only when it is the day before.** "Nights in a row" means
consecutive nights, and counting across a hole would confirm a gap on evidence a week
apart. The rule assumes the council runs every UTC day. A hole costs one more night of
waiting and never brings a move forward.

**A night that dealt pairs files a row, and a night that dealt none files none.** When every
runner is lost the evidence is empty, but the row still says so, and the sizes of the
lightly sampled ends come from the draw file. A missing row is then the one way to tell a
night nothing ran from a night that ran and lost everything.

**Tonight's pairs are read as raw files.** The collecting job has just filed them, and the
ledger door serves a day the gardener already recorded as quiet from that record, without
opening the raw files filed after it. A night the judge repairs is such a day. The nights
before it are read through the door, and the scheduler opens each window day's raw files
too, so a repaired night is not named again.

**The review checks the learned lower prior against the verified draw.** The collecting
job reads a sparse checkout. A missing history day could silently restore the configured
lower start, so review refuses a lower threshold that differs from preparation's
declaration. It checks both learned centers for a genuine legacy draw. The same function
names the bounded days for the sparse checkout and for review; a test reads the review's
input from a copy holding only those named files.

**A held night still files its row.** The newest row inside the lookback sets the
thresholds, so a night that holds files one, and the thresholds never fall back to the
configured starts while nights keep running. Editing `lower_start` or `upper_start`
does not replace a learned value inside the configured lookback (14 days by default).
Changing the floor or half-width can make the prepared geometry invalid even with
valid learned history. Inspect the prepared settings and last learned lower before
changing either; a new Judge start alone cannot repair an invalid Assembly floor.

**A window whose answers are all alike holds as `fit_failed`, and nothing else is invented
for it.** When the lower threshold starts too far below the true point, every pair beside
it is answered NO and the curve has no maximum, so the threshold cannot move. In a
simulation of that start, the first move came on a median night 9 when the start was 0.15
below the true point, night 15 at 0.20 (5 of 60 runs had not moved by night 80) and night
41 at 0.30 (43 of 60 had not). A rule that widened after a few held nights walked the
lower threshold to 0.26 instead of 0.69 in 100 of 100 simulated runs on thin evidence, so
none is added.

**Known-answer pairs are judged once a run and dealt one runner a pair.** Six pairs on each
of four runners is 24 judgments a night, and it would show that the runners agree with each
other and not that the judge is right. Dealt one runner a pair and moved one runner a night,
six judgments cover every pair on every runner within four nights.

**Their answers are one text on the night's row and no ledger of their own.** A row for each
pair for each run would be the easiest to query, and it would be a third ledger: a registry
entry, a contract, a loader, a compaction declaration and explorer consent for six values a
night. One text keyed by pair id reads down the nights of `threshold-history`, which is why
an id is never reused for different text or a different expected answer: a corrected pair
gets a new id.

**A wrong known answer changes nothing.** It is logged and stored. Holding, re-running or
stopping a night over it is not built: a held night costs the thresholds the evidence of
every pair that did come back, and nothing yet says what a failure should do. It takes a
request that names what a failure should do and what a wrongly held night costs.

**The pairs are judged before the night's own, and a fault in them is caught for that pair.**
A wrong model or a broken constrained answer then shows before the first drawn pair. Because
this stage runs first, an error in one pair's call would otherwise cost the night every pair
behind it, so it is logged for that pair and the runner goes on.

**What the known-answer pairs do not settle.** Whether the labels are right or whether the
judge is right on unlike pairs. An accuracy rate against people needs human labels, run
through [the offline evaluation](../../how-to/evaluate-content-similarity-judge.md).

**The lower target marks entry to ambiguity, not the first YES.** A handful of YES
answers on clearly different pairs can distort a crossing near zero. The configured
lower target asks where the fitted rate reaches one in four, instead of the former
one in twenty. It changes the lower estimate, not the draw budget, the band width or
the publication floor. The fit is evidence about the judge's answers, not a measure of
accuracy against independent labels.

**A score crossing suggests where to check, not what to apply.** The range
between the old edge and the candidate is what changes classification. Requiring
evidence across that range prevents a fitted curve from jumping an unobserved
slice. Removing linked articles and then checking fresh ones reduces reliance
on repeated coverage. Neither check identifies real event boundaries or proves
that a merge is right.

**No cumulative record runs beside the draw.** A running total of every pair ever judged
would assume one sampling chance for the whole history, and the draw's chances change every
night, so a total kept beside it would be wrong from the first night. The rows of
`pair-verdicts` carry each pair's own chance, which is why a night's totals can be rebuilt
from them.

**The merge line is a recipe setting.** Nothing here moves `policy.floor_min`: the
thresholds steer which pairs the judge reads and decide nothing about what publishes, so a
night of the judge being wrong, down or absent changes no published day. The run's record
names the line it grouped at.

**Nothing from an earlier design is migrated or read.** The ledgers, the score record and the
archive that came before the weighted draw are deleted with their folders; the named
retired-key migration above applies only to the current threshold-history family.
A checkout of an older
commit reads the state it wrote, because git keeps the two together.

## See also

- [autotune-content-similarity.md](autotune-content-similarity.md) - what makes two items one story, and the fixed line that decides it.
- [llm-council.md](llm-council.md) - the venue that hosts the judge and what it asks of a tenant.
- [../contracts/ledger-registry.md](../contracts/ledger-registry.md) - how `pair-verdicts` and `threshold-history` are registered.
- [../../concepts/growing-reads.md](../../concepts/growing-reads.md) - why each read here names its days.
- [../../concepts/glossary.md](../../concepts/glossary.md) - the shared vocabulary.
