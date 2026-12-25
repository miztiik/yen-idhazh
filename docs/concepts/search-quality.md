# Search Quality

**Last Updated**: 2026-12-25
Whether the archive's on-device search finds the right story: the metric, the
label set, how an operator measures it, and why no test gates it.

**This is a different instrument from [evaluation.md](evaluation.md)**, which
asks whether a published summary is faithful to its article. The two share no
data, no metric and no config: this page backs the similarity floor and the
slot count, where that one backs the confidence bands. A person arrives
holding one question or the other and never both.

Everything above scores a summary. This section scores a different promise: that
a reader who searches the archive on their own device gets back the items they
were looking for. Until 2026-08-26 nothing measured it at all, and the only
thing that looked like a measurement - five hand-written queries driven through
a browser - is a wiring check. At n=5 the standard error at recall 0.8 is 0.18,
so it cannot see a ten-point regression. It stays exactly what it is and its bar
is never raised.

The instrument is [`backend/idhazh/evals/retrieval.py`](../../backend/idhazh/evals/retrieval.py),
run by hand with `backend/utilities/measure_retrieval.py --quality` over the
days an operator names, under the
[strict search wrapper](../architecture/text-encoder.md#running-a-command-under-it).
Without `--quality`, the tool compares membership without running an encoder.
Neither reading is a test gate; tests check the ranking rules and wiring
without measuring the committed archive. Whether a change to the search
encoder's engine moves the vectors this ranking reads is a different question,
answered by the
[standing reading](../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md).

## One key is built

**The key is 60 hand-labelled intent queries** in
[`tests/fixtures/search/retrieval-queries.json`](../../tests/fixtures/search/retrieval-queries.json),
carrying 297 relevance judgements. A query is a question in a reader's words; the
relevant set is every published item that answers it, addressed by
`(date, item_id)` because an item id is unique only within a day and is reused
across days. Relevance is binary and a query has many right answers on purpose: a
topic question does, and single-gold labelling makes a working system read as
broken.

No model wrote, ranked or selected those queries. The digest's own summarizer is
the thing being retrieved, so letting it generate the query set would grade the
model with itself - which `CLAUDE.md` section 1a now permits and this eval still
refuses, because a query set that shares the retriever's blind spots cannot find
them.

A second key that needs no labeller - one query per entity tag - is not built.
[The autotune design](../architecture/publishing/autotune-search-quality.md#the-self-hydrating-key-entity-tags-no-person)
describes it and the two traps in it.

## recall@10 is the measure; reciprocal rank is a diagnostic

The surface is a flat capped list with no rank cue. Rewarding first place would
measure a claim the product does not make, so mean reciprocal rank is computed and
reported as a diagnostic only.

**The denominator is capped at the ten slots that exist.** A topic query has more
right answers than a ten-item list can hold, so `found / len(gold)` would report
a retriever that filled every slot correctly as a failure, and would move the
score whenever a labeller was generous. `found / min(gold, 10)` asks the question
the surface can answer: of the right answers you could have shown in the slots
you have, how many did you show. The uncapped figure is reported beside it.

**A miss and an absence are different failures, and conflating them makes the
instrument lie.** An item with no vector cannot be retrieved at any threshold.
Every result therefore carries two numbers: the reader-facing one over all
labelled answers, and the ranking one over the answers that carry a vector. The
second is the one to tune against, because a gap in the embedding stage would
otherwise point at the wrong code.

## The baseline, 2026-08-26

Measured on `onnxruntime` 1.29.0, against the
committed archive after the vector backfill - 2,121 published items of which
2,119 carry a vector (99.9%), 60 queries, floor 0.35, ten slots.

| Number | Value | What it says |
| --- | --- | --- |
| recall@10, all labelled answers | **0.767 +/- 0.036** (n=60) | What a reader gets today. |
| recall@10, answers that carry a vector | **0.767 +/- 0.036** (n=60) | The same number now. |
| Queries with no embedded answer at all | 0 of 60 | Every question is answerable. |
| Coverage of labelled answers | 100% | The coverage failure is closed. |
| Mean reciprocal rank | 0.842 | Diagnostic. A found answer is usually first. |
| Filled slots holding an unjudged item | 65.6% | Why the number above is a lower bound. |

**The coverage failure is fixed and the ranking number fell, and neither of
those is a surprise once you hold one thing constant at a time.** The bar was
0.85, set from 0.931 on an archive where 44.5% of items carried a vector. The
backfill took that to 99.9% and the gate failed at 0.767. Four measurements,
same 47 queries, same labels, same ranking code, separate the causes:

| Case | recall@10 | Effect |
| --- | --- | --- |
| A - archive before the backfill | 0.902 +/- 0.036 | the old baseline, reproduced |
| A' - same 944 items, today's re-encoded vectors | 0.910 +/- 0.034 | re-encode **+0.007** |
| B - whole archive, old labels, old denominator | 0.761 +/- 0.055 | competition **-0.142** |
| C - whole archive, as gated | 0.743 +/- 0.042 | denominator **-0.018** |

**There is no ranking regression.** Holding the corpus to the same 944 addresses
and swapping in the re-encoded vectors moves the number *up* by 0.007, which is
a fifth of a standard error. The entire drop is 1,175 items that the index could
not see before, now competing for the same ten slots, plus a denominator that
grew with coverage: the summed ceiling over those 47 queries went from 85 slots
to 246.

**The 0.767 is a lower bound on recall, not recall.** The labels were pooled
from an index that could see 44.5% of the corpus, so a right answer with no
vector could not be found by the labeller and could not be labelled. It can be
retrieved now, and the metric counts it as a wrong answer. Measured: of the 382
unlabelled items occupying a slot, 212 - **55.5%** - were unembedded on
labelling day. `crude-oil-price` scores 0.000 and is the clearest case: the five
items above its gold are US commercial crude inventories, record US crude
production, EIA crude stocks, Q2 petroleum market volatility and the Brent
price. Every one of them answers the query's own written intent, "items about
crude output, crude imports or the crude price". None of them is labelled. The
labels are incomplete, not wrong, and no label was changed to raise the score.

**This is pooling bias, and it is what makes the obvious reading wrong.**
The drift reads as correct on the reasoning that a new day can only add
distractors. The measurement says otherwise: most of what takes a slot from a
labelled answer is another right answer nobody judged. So the drift is partly an
artifact, and the number will keep sliding for a reason that is not a regression.

**The instrument prints its own blindness on every run.** `RetrievalReport`
carries `unlabelled_share` - the share of filled slots holding an item no
labeller judged either way - so every reading says how blind it is.

## Moving search to the month index cost nothing, 2026-08-27

The archive stopped carrying every committed day and started fetching
`index/<YYYY-MM>.json` with its sibling vector file. That is 1.7 MB off
the page, and the question a byte saving can never answer on its own is whether
the index lost information the day payload carried.

Measured on the same checkout, same 60 queries, same labels, same ranking, same
embedded queries - the only difference is which file the vectors came out of:

| Case | recall@10 | MRR | Corpus |
| --- | ---: | ---: | --- |
| Day payloads, the surface being deleted | 0.756 +/- 0.037 | 0.816 | 2,235 of 2,237 carry a vector |
| Month index, the surface being shipped | 0.756 +/- 0.037 | 0.816 | 2,235 of 2,237 carry a vector |

**Identical to three decimals on every number the report carries.** That is the
expected result rather than a lucky one: the index projects the same int8 bytes
the day payload held, and it decodes them with the `scale` its own header states
rather than a constant, so nothing about the arithmetic changed.

**The reader-facing number moved from 0.767 to 0.756, and the index is not
why.** The baseline above was taken over 2,121 published items; this checkout
holds 2,237. Both cases moved together, which is exactly the pooling drift the
paragraphs above predict - 116 more items competing for the same ten slots
against a frozen label set, and 66.6 percent of filled slots now hold an item no
labeller judged, up from 65.6 percent. 0.756 is 0.3 standard errors under the
baseline.

## The archive grew into the bar, 2026-08-31

The eleventh published day landed and the gate failed at **0.68978 against a bar
of 0.69** - short by 0.00022, which is one percent of one standard error. The
drop is real and it is not the ranking. The same four cases as 2026-08-26, over
the same 60 queries, the same labels and the same ranking code, on `onnxruntime`
1.29.0, alone on the machine:

| Case | recall@10 | Effect |
| --- | --- | --- |
| A - the archive at the last green commit, 3,485 items | 0.69163 +/- 0.04092 | that baseline, reproduced |
| A' - the same 3,485 items, today's vectors | 0.69163 +/- 0.04092 | re-encode **+0.00000** |
| B - the whole 3,596-item archive, old denominator | 0.68978 +/- 0.04124 | competition **-0.00185** |
| C - the whole archive, as gated | 0.68978 +/- 0.04124 | denominator **+0.00000** |

**There is no ranking regression, and A' is the case that says so.** Reading the
same 3,485 addresses with today's committed vectors gives the identical number
to five decimal places, because **0 of the 10 older day payloads changed a
byte** - published days are immutable and the hashes prove it. The whole
-0.00185 is 111 new items competing for the same ten slots against labels pooled
on 2026-08-26. **70.8 percent of filled slots now hold an item no labeller
judged**, against 65.6 percent then, so most of what takes a slot from a
labelled answer is another right answer nobody judged.

**The denominator cannot move any more, which is the one thing that changed
since 2026-08-26.** Then, coverage went from 44.5 percent to 99.9 percent and
the summed ceiling grew from 85 slots to 246. Now the label set is frozen and
every labelled answer already carries a vector, so the ceiling is 294 slots in
both cases and B equals C exactly. Competition is the only mechanism left.

**Archive growth changes what a frozen label set measures.** A new relevant
item can displace a labelled answer without reducing search quality. Compare
the same labelled population and separate coverage from competition before
treating a lower recall as a regression.

## Why no test gates recall

**A frozen label set scored over a growing archive measures the publishing rate as
well as the ranking.** The result list holds ten slots and the labels are frozen,
so every new item that outranks a labelled answer evicts it, while the
denominator, `min(gold_with_vector, slots)`, does not move. Measured 2026-09-04
at -0.0000479 recall per published item, about 0.031 a day: one publishing day
moved the instrument by 39 percent of the eight-point effect a gate exists to
catch. No constant bar survives that. Completing the labels would reset the level
and the slide would restart; scoring judged items alone would report 1.0 whenever
any right answer appeared, because the labels carry no negative judgements; and a
trend against the previous run stays confounded, because that run's archive
differs from this one's.

**Completing the labels is still worth doing, and it lands on its own.** Judging
only the items the ranker put in the ten slots would raise recall by construction.
A sound re-label pools deeper than the slot count from a dense and a lexical
retriever and judges every candidate against the written intent by one rule, so
the movement is attributable to labels or to the system and never to both.

**Search quality is a measurement, not a test (2026-10-03).** It is a fact about
published data and labels, not a behaviour code gets wrong on its own
(`CLAUDE.md` section 12 rule 4), and a gate over the committed archive would read
more with every published day (Guardrail #12). The backend tests check the ranking
rules and the encoder hand-off on their own inputs. An operator prints recall and
the floor's null-score evidence with `measure_retrieval.py --quality` under the
strict search wrapper over named days, and tunes the floor and slot count against
that reading. What the project gives up is an automatic alarm when a ranking
change costs recall: a person runs the tool before changing the encoder, the floor
or the ranking.

## The similarity floor is a selector, measured

Below the floor a result is not shown at all. It is never reported to a reader as
a quality signal, and no page prints a score.

Re-measured 2026-08-26 against the backfilled archive (2,119 embedded items):
**126,843** same-domain non-answer pairs - a real question against a real item
that does not answer it - score a mean of 0.0761, a p95 of 0.2716 and a p99 of
0.3992. The 297 right answers score a p10 of 0.3753 and a median of 0.5314. The
two distributions overlap, so there is no clean cut, and any floor trades a
right answer against a wrong one.

**The noise did not move when the corpus did.** The earlier reading over 34,715
pairs was mean 0.074, p95 0.269, p99 0.399. At 3.7 times the pairs the numbers
agree to three decimal places. The floor therefore stays at 0.35, which is the
p98.12 of same-domain noise.

| Floor | Non-answers surviving | Right answers kept | recall@10 |
| --- | --- | --- | --- |
| 0.20 (was shipped) | 11.68% | 98.7% | 0.770 |
| 0.30 | 3.55% | 96.0% | 0.770 |
| **0.35 (shipped)** | **1.88%** | **93.6%** | **0.767** |
| 0.40 | 0.99% | 85.2% | 0.747 |
| 0.45 | 0.50% | 76.4% | 0.694 |

0.45 would buy silence on every off-domain question tried for 0.073 of recall, which is two
standard errors and so a measurable loss. It is not bought.

**A probe stops being a probe when the archive grows into it.** An off-domain
question, "restoring a 1960s mechanical wristwatch movement", stopped being
off-domain the moment the backfill made the archive's smartwatch items reachable:
it returned a Pebble Time 2 review at 0.413 and a Garmin deal at 0.360. Those are
wristwatches. `measure_retrieval.py --quality` prints the null scores, the share
of question and non-answer pairs that clear the floor and their p99, so the floor
is judged against the noise it exists to cut rather than against a few chosen
questions.

## Design rationale

**The eval lives in the backend (2026-08-26).** A browser test measures whether
search runs, not whether it works, and pays a 43 MB encoder download to do it.
Retrieval quality is arithmetic over committed vectors and needs no page.
Authority: Andre.

**The floor moved on evidence, not on taste (2026-08-26).** The estimate before
measuring was 0.35 to 0.45. The measurement put it at the bottom of that range
and said why: past 0.35 the cost in right answers becomes larger than this
instrument's own spread. Authority: Andre, Guardrail #10.

**The floor stayed where it was because the noise did (2026-08-26).** The
corpus grew 3.7x in scored pairs and the same-domain noise distribution did not
shift past the third decimal. Raising a floor the measurement says is correct,
in order to silence one off-domain question, is fitting the knob to the question.
Authority: Andre.

**The labels close on 2026-08-26, so a reading over a later window holds no
labelled answer (2026-09-22).** Over the newest month the reading came out at
recall 0.000, with all 60 queries unanswerable over 7,044 items. That is a fact
about the window, not about search: name days the labels cover. Authority: Andre,
Guardrail #10.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| Raise the five-query browser fixture's bar and call it the instrument | At n=5 the standard error at recall 0.8 is 0.18. It cannot see a ten-point regression, so raising its bar would buy noise. | Andre |
| Judge quality by mean reciprocal rank | The result list is flat and capped and carries no rank cue. Rewarding first place would measure a claim the product does not make. | Andre, Jony |
| One right answer per query | A topic query has many. Single-gold labelling reports a working system as broken and makes the number a function of which answer the labeller happened to pick. | Andre |
| `found / len(gold)` with no cap | Twenty right answers cannot fit in ten slots, so a perfect retriever would score 0.5 and a stingy labeller would score higher than a thorough one. | Andre |
| Substitute the vertical for the missing entity slug in the entity-tag key | A vertical holds 72 to 168 items, which caps recall@10 at 0.06 and measures nothing. Substituting a different grouping would also manufacture a green number from a dimension the product does not use. | Andre |
| Use an item's own key points as a free query | The summarizer wrote them. A query generated by the model whose output is being retrieved shares its failure modes, so it cannot find them. `CLAUDE.md` section 1a would permit it; this eval refuses it on the measurement, not on the rule. Moot since 2026-09-24: the field left the pipeline. | Andre |
| Lower the labels or raise the floor until recall passes 0.5 | An instrument that reports bad news is doing its job, so the labels and the floor stay where the measurement put them. | - |
| Drop the 13 newly answerable queries, or the queries that score worst | The queries did not change; the corpus did. Removing `crude-oil-price` because it scores 0.000 would delete the single clearest piece of evidence that the labels are incomplete. | Andre |
| Count an unlabelled item in a slot as correct because it looks relevant | That is the metric grading itself. Relevance has to be judged against a written intent by a rule applied to every candidate, in a pool deeper than the slots, or the number means nothing. | Andre |
| Raise the floor to 0.42 so every off-domain question returns nothing | 0.42 silences the smartwatch match and does not silence "competitive bridge bidding" matching an offshore wind auction, which needs 0.44 and 0.073 of recall. The floor would be set by whichever question happened to be written down rather than by the noise it exists to cut. | Andre |

## Separate article-neighbour evaluation

The offline `story_dataset` instrument compares an article with other articles,
not a reader's query with search results. It does not change the browser metric,
its labels or production settings.

Primary and independent review memberships use the same typed-parent check.
It resolves only explicitly reviewed catalogue aliases, then uses the resolved
child's declared parents. It also resolves aliases in those parent references,
including the declared parents of local proposals. It does not merge names or
collect parents from historical identities. Local proposals stay pending until
their batch has an explicit resolution. Pending paths still check every known
parent link. Validation changes no stored labels, evidence or history bytes.

Catalogue review builds one immutable `CatalogContext` for the updated snapshot
and uses it to check every retained primary and independent review, including
superseded records. The context indexes identities, explicit alias chains and
the resolved child's declared parents once, rather than rebuilding the catalogue
for each record or edge. The write transaction still covers the revision check,
all history validation and publication, so concurrent imports cannot escape the
check. Helpers that audit many records should build one context from their exact
snapshot and call its `resolved_paths` method. Never reuse it for a later
snapshot. Worker imports build their context from the batch's frozen catalogue,
not from the latest catalogue.

`python -m idhazh.story_dataset.build_vector_snapshots materialize-candidate` takes
`--candidate-root`, `--candidate`, `--state`, `--source-root` and
`--output-root`. It concatenates only registered units for that pinned candidate
into a separate evaluation root. It copies their native arrays and official
metadata, checks source text, order, settings, model revision and numeric bytes,
and records the immutable state and unit hashes. It performs no inference.
An unknown historical revision stays unknown; no historical row is borrowed
to fill a new candidate's missing coverage.
`python -m idhazh.story_dataset.candidate_cli import` validates every retained
unit and the incoming one, then publishes one immutable candidate state. A unit
that fails validation publishes no state.

Prediction and evaluation require the exact candidate snapshot hash in frozen
development settings. Once confirmation is opened, another settings hash is
refused. A changing catalogue, incomplete independent judgments or an unfixed
event-connected partition blocks a quality comparison; complete vectors alone
do not name a winner. The old 935-pair regression frame is not new hierarchy gold.

Here **Precision@k** is relevant returned neighbours divided by k.
**Recall@k** is relevant returned neighbours divided by all relevant neighbours
in the completely judged, declared universe. **NDCG@k** compares discounted
graded relevance with its ideal order. These are distinct from overlapping
cluster pairwise precision, recall and F1, which compare predicted shared
memberships with supported shared memberships.

## See also

- [evaluation.md](evaluation.md) - the other instrument: whether a summary is faithful to its article.
- [digest.md](digest.md) - what a reader is searching over.
- [config/appearance.md](config/appearance.md) - the similarity floor and the slot count.
- [../architecture/publishing/frontend.md](../architecture/publishing/frontend.md) - the search control and what it downloads.
- [../reference/site-weight.md](../reference/site-weight.md#bounded-loading) - the transfer cost of search metadata and vectors.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #10 (measured, not estimated).
