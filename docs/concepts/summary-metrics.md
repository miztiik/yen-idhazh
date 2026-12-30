# Summary Metrics

**Last Updated**: 2026-12-30

What a retained measurement says about a summary, an extraction or a run.

Digest Work writes summary measurements through `buildDigestEvalRow` in
[build-digest-eval-row.ts](../../services/digest-worker/src/build-digest-eval-row.ts).
`EvalRow` owns their persisted fields.
[Evaluation](evaluation.md#faithfulness-scored-twice) defines the HHEM
faithfulness scores, their window geometry and the confidence thresholds.

## Summary measurements

Table A

| ID | Column | Meaning and limit |
| --- | --- | --- |
| A1 | `compression` | Summary word count divided by full-source word count. This is a length ratio, not a confidence grade. |
| A2 | `source_words_before_cap` | The extractor's full body count, or null when an old cut article's original length is unknowable. |
| A3 | `source_words` | The same extractor counter after the cap. It cannot exceed a known pre-cap count. |
| A4 | `summary_words` | The summary word count, using the retained word tokenizer. The model is asked for no length, so nothing grades this count against a target. |
| A5 | `score_ms` | The faithfulness scorer's elapsed milliseconds for this item, not the model's writing clock. Historical zeroes can mean unmeasured, not instant. |

Digest Work composes the retained eval row. Assembly reads that row back
rather than recomputing its scores.

## The cut flag says the article was cut

`truncation_flagged` is `Article.truncated`: extraction cut the body at
`extract.truncation_cap_tokens`. It is not inferred from a score gap.
Extraction remains the only stage that cuts article input.

The most direct cut reading is
`source_words_before_cap > source_words`. Both counts come from the extractor,
so their difference measures the cut rather than two tokenizers disagreeing.
Null pre-cap length stays unknown; it is never filled with zero or the cut
length.

Historical flags predate this meaning. The console keeps its existing
`CUT_FLAG_MEANS_A_CUT_FROM` boundary; an earlier flag cannot establish that an
article was cut. The HHEM pair and its validated delta remain independent
measurements, with the windowing limits described in [evaluation](evaluation.md).

## Two rates that score the run, not a summary

The publisher's day-metrics builder,
[build-day-metrics.ts](../../backend/digest-publication/src/build-day-metrics.ts),
joins the day's item-health extraction records to its published items.
`DayExtraction` stores counts, not precomputed rates, so a window can sum the
counts and divide once.

Table B

| ID | Rate | Numerator and denominator |
| --- | --- | --- |
| B1 | Chartable but not charted | Published chartable articles without a chart, divided by published chartable articles. Unpublished candidates cannot inflate it. |
| B2 | Span integrity | Articles whose element spans still slice their own characters, divided by articles the extraction pass measured. |

An empty denominator produces null, not zero. Neither rate gates publication.
Span integrity remains an item-level trust control; a damaged span degrades its
own item and records why.

Chartability uses `visuals.min_chart_points`, the planner's existing threshold,
not an independent reporting knob. The extraction classes and their limits
remain defined by the [element contract](../architecture/extraction/elements.md).

## Design rationale

Reference-free metrics do not all answer the same question. Faithfulness asks
whether a sentence is supported by the source; completeness asks whether the
important facts survived; conciseness asks whether the retained sentences earn
their place. A metric that combines them can hide one failed dimension, and a
copying-oriented metric can reward extraction without proving factual support.
Long inputs also need sentence-level checks over source windows rather than one
whole-summary score, because whole-summary scoring mixes missing coverage into
faithfulness.

Judge and model metrics remain measurements, not labels of truth. Position,
verbosity and familiar wording can bias a judge, and a self-judged fluent reply
can be wrong without looking wrong. Current publication therefore retains HHEM
and drops the retired heuristic cells; any future sampled judge must carry its
own evidence and cannot silently recreate those cells or gates.

The checker bundle is `metrics-6`. Removing heuristic measurements changes
which cells a row carries, not the HHEM model, weights, window or confidence
cuts. Old rows keep their recorded versions, bands and scorer identities.
A run that evaluated nothing still records no scorer identity.

The adjacent-sentence cosine was retired because it can reward repeated
sentences and no Digest quality decision used it. Historical cells are dropped
by name when read; archived files are not rewritten.

`extraction_suspect` is retained only for old-row compatibility and is not a
semantic extraction check. Current writers emit it as false. A clean
faithfulness score over wrong page furniture is still a blind spot, and this
field must not be presented as evidence that the article was extracted
correctly.

Native readers discard retired cells by name. Current eval rows and day, run
and human-label records omit their retired measurements and aggregates.
Historical confidence reasons and copied-source failure tokens remain decodable
only where an old payload needs them. No archived payload is rewritten, and an
unknown key or invalid retained value still fails validation.

The summarizer no longer measures or rejects copied text, and no model-score
gate replaces that. The offline prompt loop is removed because all of its
promotion targets were retired; it has no replacement promotion rule.

## See also

- [evaluation.md](evaluation.md) - faithfulness and confidence.
- [../architecture/sources/extraction-quality.md](../architecture/sources/extraction-quality.md) - structural extraction rules and failure classes.
- [config/summary-length.md](config/summary-length.md) - what gets summarized, and the extraction cutoffs.
- [../architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md](../architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md) - retained console consumers.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - native contract and compatibility rules.
