# Autotuning summary quality: the metrics and the loop

**Last Updated**: 2026-12-30

How yen-idhazh measures whether a summary is good, and how the thresholds tune themselves with no human
in the loop.

**Status: design of record, not deployed behaviour.** Faithfulness (HHEM) ships today and is defined
on [../../concepts/evaluation.md](../../concepts/evaluation.md#faithfulness-scored-twice). Adjacent-sentence
coherence was retired on 2026-12-19; its current status and read compatibility are in
[summary metrics](../../concepts/summary-metrics.md#design-rationale). Fluency and the autotuning loop
below remain target design. Plan 36 was to build it; on 2026-10-11 plan 36 moved into
[plan 65](../../../TODO/20261011-65-summary-fidelity-judge-plan.md), which decides, question by question, what of this design is built. The design
reuses the `LLM-COUNCIL` workflow that the same-event similarity judge runs in
([how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md)).

## The retained and proposed metrics

We are a summarizer, not a retriever answering a query. RAGAS measures a
retriever plus a generator answering a query; we have neither a retriever nor a query, so its
`Context Precision` and `Context Recall` have nothing to score here, and `Answer Relevance` is a
question-answering metric with no question. The chart labels are `Faithfulness` and `Fluency`. Lexical coverage and
number/copying heuristics are retired, not replacement gates.

| Chart label | Instrument | Reads | Output | Stage | Role |
| --- | --- | --- | --- | --- | --- |
| Faithfulness | HHEM-2.1-Open cross-encoder | article + summary | 0..1 | same-day digest job | gate: block (absolute) + downgrade (adaptive) |
| Fluency | G-Eval (summariser as judge) | summary only | 0..1 | next-day council, sampled | monitor (watch), next-day |

### Recognised-name mapping (for anyone arriving with RAG vocabulary)

| Our label | SummEval | RAGAS (why it does not fit) |
| --- | --- | --- |
| Faithfulness | consistency | Faithfulness - the one clean overlap (grounded in the source, no invention) |
| Fluency | fluency | none |
| (not measured) | - | Context Precision, Answer Relevance - retriever/QA metrics, no retriever, no query |

## How each is measured

- **Faithfulness** is defined on
  [../../concepts/evaluation.md](../../concepts/evaluation.md#faithfulness-scored-twice), which owns
  the windowing, the two scorings and what the gap between them means. What matters here is only its
  role in the loop: it is the one metric reliable enough to WITHHOLD a story, and it withholds at the
  proposed absolute 0.50 line, never at the drifting adaptive floor (see the publish gate).
- **Fluency** = G-Eval. The summariser judges its own output's readability on a 1-5 scale, one
  grammar-constrained digit, scored from the first-token probabilities rather than the digit itself:
  `raw = sum_{i=1..5} p_i * i`, stored as `(raw - 1) / 4` in `[0,1]`. Input is the **summary only**
  (no source needed, which is what lets it run next-day). It judges fluency and nothing else -
  a holistic "good summary" score collapses dimensions and games easily.

## The autotuning loop

No human labels. Each metric gets an adaptive floor - a percentile of its own rolling distribution,
folded and fitted daily, flipped to the low tail because
for a quality metric low = bad. The adaptive floor DOWNGRADES or WATCHES; the one line that WITHHOLDS
is the proposed absolute HHEM 0.50 and does not drift. Sane defaults ship - faithfulness
seeds its floor from the ~6,966 committed HHEM readings on day one - and the loop's own first fortnight
replaces the transplanted numbers on the other proposed instruments.

```mermaid
flowchart TD
  subgraph sameday["Same-day - the digest job (article still on the runner)"]
    sum["summary"]
    art["source article"]
    sum --> hhem["HHEM<br/>Faithfulness 0..1"]
    art --> hhem
    hhem --> row[("EvalRow<br/>state/raw/summary-quality-evals")]
  end

  band["yesterday's FittedMetricBand"] --> gate{"Publish gate (veto chain)<br/>faithfulness &lt; 0.50 absolute?"}
  hhem --> gate
  gate -- "yes -> withhold" --> withheld["withheld (not published)"]
  gate -- "no -> publish<br/>(adaptive floor downgrades faithfulness)" --> pub["published item<br/>+ publish_decision stamp"]

  subgraph nextday["Next-day - LLM-COUNCIL (reads committed EvalRows only)"]
    sample["stratified sample<br/>~30 summaries/day"] --> geval["G-Eval judge<br/>Fluency 1..5 -> 0..1"]
    geval --> row
    row --> fold["Fold -> MetricScoreDistribution<br/>(fixed-size rolling histogram)"]
    fold --> fit["Fit -> adaptive downgrade/watch floor (p05)<br/>damped (raise), gated, clamped"]
    fit --> fitted[("FittedMetricBand<br/>state/summary-quality")]
  end

  fitted -. "sets tomorrow's gate" .-> band
```

### The fitted band (sane defaults, self-correcting)

Fold every committed per-item score into a fixed-size slot record (a rolling histogram that never
grows with the archive), then walk the slots from the low tail. Each metric's band carries two floors:

- **Block floor - absolute, not adaptive.** The proposed absolute HHEM 0.50 line - and it does not move with the fleet. Only faithfulness has one,
  because a false claim is the one failure where no story beats the story.
- **Downgrade/watch floor - adaptive p05** of the rolling distribution. Below it, faithfulness
  DOWNGRADES (the low-confidence marker) and the other metrics only WATCH (an operator alarm).
- **Damping 0.15 new / 0.85 old, one-directional - damp the raise.** Raising a floor withholds or
  marks MORE, which is the invisible-deletion direction (a withheld good summary is a story the reader
  never sees), so a rise is damped and needs sustained evidence; a fall (act less) lands at once. This
  is plan 34's invariant: the move toward more invisible deletion is always the damped one.
- **Gates**: a fit runs only once its distribution has enough days and samples. Faithfulness seeds
  from the committed HHEM history, so its gates clear on day one; the other instruments are record-only until
  their distribution fills (~5-10 days).
- **Settled**: when the fit stops moving week-on-week, council cadence drops to weekly and returns to
  daily on its own.

Why the block is absolute and only the downgrade is adaptive: a percentile floor is relative, so it
rises as the summariser improves and would start withholding absolutely-fine stories with no signal
they went missing. A withhold must bind to an absolute property of the artifact ("asserts an
unsupported fact"), which does not drift. The adaptive floor is safe to move because a downgrade is
visible and recoverable and a watch touches no reader at all.

## The publish gate - "content decides its future"

Today HHEM sets a saved band and the item publishes anyway, with no mark for the reader. The loop promotes that to a decision,
and the decision is a **veto chain, never a composite** - averaging these axes into one number would
dilute the one reliable signal (HHEM) with different instruments and erase which axis fired, so the
gate reads each metric separately and takes the most severe action any of them earns. A displayed
"overall" number, if the console ever wants one, feeds no action.

Each metric carries an **action config - `block`, `downgrade` or `watch`** - so the loop is fully
instrumented and the action is a knob, not a hardcode. The proposed defaults:

| Metric | Default action | Why |
| --- | --- | --- |
| Faithfulness | **block** below 0.50 (absolute), **downgrade** below the adaptive floor | A false claim is the one failure where silence beats the story |
| Fluency | **watch** | Scored next-day, after the item shipped - it can only alarm on a fleet-wide slide |

Under this proposal, below-0.50 faithfulness is **withheld**; a faithfulness below its
adaptive floor is **downgraded** with the low-confidence marker; everything else only moves an operator
alarm. Any metric's action can be promoted on its track record.

The gate reads **yesterday's** committed fitted band, so it is at most one day stale. It ships behind a
flag, default off; while off it **stamps the decision but never suppresses**, so a person reads one
corpus turn of what it WOULD have withheld before it is allowed to withhold. Withholding a story is a
reader-safety decision applied to an editorial content call (Editor); the metric-to-action map
is Editor's, and changing the withhold floor or the standing permission is a Level 5 change.

The withhold RATE is itself watched: a thin-but-true digest beats a full-but-false one, but a rising
withhold rate is a bad-summariser day an operator must see, not a digest silently going hollow.

## Where each metric runs, and why

The binding constraint is that article bodies are gitignored and gone the next day. So anything that
needs the source (faithfulness) is computed the day the item is fresh; only summary-only
metrics (fluency) can be computed next-day in the council. Faithfulness lands on one committed eval
row same-day; the council next-day only folds those numbers
into distributions, fits the bands, and spends the one decode G-Eval fluency needs on a small daily
sample.

## Design rationale

The first improvement instrument is a paired champion/challenger test, not a
training loop. Both summaries must come from the same stored article and be
scored by the same observed judge build. Pairing controls article difficulty;
an A/A run measures false alarms and variance, and a fresh confirmation set
checks the selected winner rather than trusting the best of several attempts.

A faithfulness score is a noisy proxy, not ground truth. One improvement metric
is therefore guarded by non-inferiority on completeness, copying, unsupported
numbers, hedging, HHEM and a held-out judge from another model family. Judge
error reduces the effect the test can observe, so sample size must follow the
measured article-level variance and judge qualification rather than a fixed
night count. Planted faults and controls qualify or drift-check a judge; they
do not establish real-world accuracy by themselves.

Length stays a recorded covariate and never an objective or output cap.
Fine-tuning follows only after the paired harness produces evidence and judged
pairs. The exact quantized candidate that will serve must pass the same
evaluation; a gain from an unquantized training checkpoint is not evidence for
the production artifact.

## Rejected alternatives

| Option | Why it was rejected | What would bring it back |
| --- | --- | --- |
| UniEval, a learned judge scoring four axes at once (T5-base) | It now exists as a standalone saved-summary comparison service and workflow, not as a Digest selector or gate. It has its own schemas and runtime, but no human-rated Digest sample, persisted publication evidence or Council/console contract. | A measured sampled evaluation gain over retained HHEM and the current saved-summary instrument. Do not call standalone execution adoption. |

## See also

- [../../concepts/evaluation.md](../../concepts/evaluation.md) - the eval ledger, HHEM, and the metrics that ship today. Faithfulness is defined there, not here.
- [../../concepts/summary-metrics.md](../../concepts/summary-metrics.md) - what one number about one summary means, and what it cannot see.
- [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) - the council judge that ships today: the `LLM-COUNCIL` workflow this loop reuses.
- [../../concepts/pipeline-loop.md](../../concepts/pipeline-loop.md) - where the next-day council sits in the two loops.
- [../../../TODO/20261011-65-summary-fidelity-judge-plan.md](../../../TODO/20261011-65-summary-fidelity-judge-plan.md) - plan 65, which took over plan 36 on 2026-10-11; its Table RE says what it takes from this page and what it leaves.
