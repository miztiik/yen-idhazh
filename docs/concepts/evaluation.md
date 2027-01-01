# Evaluation

**Last Updated**: 2026-12-30

How a published summary is judged, and how the judgement is kept honest. This page fixes the vocabulary; the confidence thresholds are `evaluation.band_high_min` and `evaluation.band_medium_min` in `config/idhazh.json`. For a plain-English version, see the interactive page [how a summary is checked](summaries/check-a-summary.html).

**It is one of three, and a person arrives holding one question of the three:**

| Page | The question |
| --- | --- |
| this page | how is a published summary judged, and how is the judgement kept honest |
| [summary-metrics.md](summary-metrics.md) | what does one number about one summary mean, and what can it not see |

**Whether archive search finds the right story is a different instrument and lives in [search-quality.md](search-quality.md).** Whether the live summarizer resists polluted inputs and prompt injection is measured separately by the closed-loop model-guardrails canaries in [../architecture/summarize/model-guardrails-canaries.md](../architecture/summarize/model-guardrails-canaries.md). The instruments share no data, no metric and no config knob, and a person arrives holding one question or another.

## The problem being solved

Every summary reads equally confident. A wrong one is not visibly different from a right one - that is what makes generated text useful and what makes it dangerous. A reader cannot audit it, and the person who built the pipeline stops reading the output within a week. So the system has to measure its own work on **every item whose inputs changed**, continuously, and the measurement has to be committed rather than recomputed on demand.

That qualifier is now the whole of the story rather than a promise: **there is no
skip.** The stamp that was going to define one was deleted on 2026-09-12 along
with the unwired classifier and its ledger, and nothing has asked for a skip
since
([../architecture/contracts/determinism.md](../architecture/contracts/determinism.md)).
A run measures every item it produces. Do not read a missing row as proof that an
unchanged item was skipped - nothing skips.
Sampling is a different thing entirely, and it is not done - see the rationale
below.

The failure this score does not catch is a slow one: extraction can break on a
site redesign, summaries can describe navigation chrome, and every faithfulness
score can stay healthy because the summary is faithful to the bad text it was
given. HHEM checks support in the text the summarizer saw; it does not prove
that text is a meaningful extraction of the page. Source health and structural
extraction checks are separate controls, and a semantic extraction-rot
measurement remains unimplemented.

## Faithfulness, scored twice

The primary measure is **faithfulness**: does the summary assert things the source actually said? It is scored twice on purpose:

- against the text the model **actually saw** (post-truncation), and
- against the **full article**.

A single score cannot distinguish invention from a summary supported only by
the part the model saw. The validated score difference records that comparison;
it does not set the extraction-cut flag or prove the cut's cost, because window
geometry also affects it.

### The gap, and the 2,232 rows that never measured it

The work stage carries the sanitized article twice: the cut text it shows the
summarizer, and the whole body it shows the job-local scorer. `Article` persists
only the cut text. Neither score request is stored or sent outside the job.

That was not true until 2026-08-27. Both the production and the validation
callers passed `article.text` as both inputs, so the two HHEM scores read one
string and the documented gap was zero by construction. Measured over the whole
committed ledger at that date, `hhem_delta` is exactly 0.0 on **2,232 of 2,232
rows** and `hhem` equals `hhem_full` on every one.

**A row stamped before `2026-08-27T20:30` recorded two scores of one text.** On
those rows a zero gap means the gap was never measured, and reading them as
evidence that truncation costs nothing is reading an instrument that was not
plugged in.

The scorer is deterministic, so identical texts are now scored once and the
answer reused. About 97 percent of items are never cut, so most items pay one
pass instead of two.

The digest uses a [job-local scorer](../architecture/evaluation/digest-faithfulness.md).
`scorer_version` records the publisher weight digest and the verified graph,
tokenizer and runtime identity. An unavailable scorer does not invent a score.

### The two source word counts are one counter, before and after the cap

`source_words_before_cap` is `Article.source_word_count`, the words in the
extracted body before `extract.truncation_cap_tokens` cut it. `source_words` is
`Article.word_count`, the same counter applied to what survived. The difference
between them is the cut, and nothing else. They are the names item-health gives
the same two facts; a row written before the rename, under
`source_word_count` or `source_seen_word_count`, still reads under the new name.

**A row stamped before `2026-08-27T20:00` measured something else.** Both cells
came off the post-cap string through two different counters -
`len(_WORD.findall(t))` against `len(t.split)` - so the difference measured
the counters. Over the 2,232 rows written before that stamp the two agree on
287, `source_word_count` is larger on 1,355, and `source_seen_word_count` is
larger on **590**, which is impossible when one string is a cut of the other.
Read as a truncation signal the pair said 87 percent of items were truncated;
counting the rows sitting on the 1,923-word cap says 6.3 percent. The first
number is wrong by a factor of fourteen, and it was quoted inside this project
before anyone checked the impossible direction.

**Two things now stop it happening again.** `EvalRow` refuses a row whose seen
count exceeds its full count, mirroring the rule `Article` already enforces -
the pair could only stay wrong while nothing compared the two cells. And
`source_words_before_cap` is nullable, so a row can say it does not know instead of
naming a number nobody measured.

**The committed rows were rewritten**, by a one-shot utility retired on
2026-09-13 with the month layout it addressed, in the commit that added the rule
(`CLAUDE.md` section 10). It recovered rather than guessed. An article under the
cap **is** the text the model saw - truncation returns such a body
unchanged, and `Article.word_count` counts that same string - so its full length
equals its recorded seen length exactly, and **2,204 rows got a real number
back**. The **142** rows sitting on the cap were emptied: extract discarded that
body, and copying the seen count into them would have replaced a wrong number
with a different wrong number. Null is the fact; zero would say the article was
empty. Rows are selected by their own `version` stamp, so the **220** rows the
fixed writer had already produced were left alone.

### The runtime must refuse, not shift

A llama.cpp server shifts an oversized prompt by default. It drops the middle
and answers about a document it no longer holds. HHEM then scores a faithful
summary of text we never sent as a hallucination, and names the wrong cause -
the same defect this page exists to catch, arriving from the runtime instead of
the extractor. The server therefore runs with `--no-context-shift`, so a prompt
that does not fit is refused, and the item records `context_exceeded` rather
than a score nobody can read
([../architecture/sources/item-health.md](../architecture/sources/item-health.md)).

### The window a score was measured over

An article longer than one window is read in overlapping windows and the score
is the **best** window, never the average. A claim is supported if any part of
the article supports it, and a mean would drive the score down as the article
got longer - which would manufacture a large truncation gap on exactly the
longest articles and invert the flag that exists to catch it.

The geometry is two knobs, `evaluation.chunk_words` (900) and
`evaluation.chunk_overlap_words` (150). They were constants in code until
2026-08-28.

**Neither default moves today.** HHEM-2.1-Open has no maximum input length, so a
wider window is mechanically allowed. What is missing is a reason to pick a
number: **no human labels exist**, so nothing here can say whether a wider window
scores more truthfully or just differently, and a sweep would show only that the
number moves (Guardrail #10).

**Every window is now the full window, the last one included.** Until 2026-08-28
the walk stepped past the end of the article and the final window was whatever
remained. That window was short on **every** premise longer than one window -
3,100 of 3,100 lengths from 901 to 4,000 words, as little as one word and 370
words on average against 900-word rivals. Because the aggregation is a max, a
partial premise competed against full ones on every long article, and it could
win: a stray window holding one supporting sentence and nothing to contradict it
scores high on almost anything. The last window is now anchored to the end of the
article, so it holds the same 900 words every other window does.

Anchoring buys correctness now and time later. At the cap of 2500 committed when
this was written, the cut point was 1,923 words and an article took 3 windows
either way. At 3,846 words it takes 6 windows unanchored and 5 anchored, which is
16.7 percent less scorer work on a full-length item - a saving that arrives when
the cap does. The cap reached 3,846 words on 2026-08-29 and 7,692 words on
2026-09-09, so the saving has arrived and it grows with every move: `hhem` reads
the post-cap text, so its window count doubles with the cap, while `hhem_full`
reads the body before the cut and is unchanged by any of this.

**Anchoring does not restore `hhem_full >= hhem`.** The two window sets are still
not nested: a cut article's last window is not a window of the whole article, so
the two maxima are taken over different premises and the gap can still come out
positive. Anchoring removes the runt as one cause of that. Only re-scoring the
cut items says what is left.

**What this reset cost, stated rather than implied.** `scorer_version` now spells
the geometry as `window=900/150/anchored`, between the instrument's identity and
the thresholds read off it, so rows measured under the older geometry belong to a
different instrument. The alternative - leaving the geometry out of the string -
is worse, because rows measured over a 900-word premise and rows measured over a
runt would pool silently and nobody could tell them apart afterwards.

The window geometry has its own component in `scorer_version`; a window change
does not by itself change the checker-bundle version.

### Slicing costs a long article 0.40 of its score, and the direction is now measured

The window is a knob, and until 2026-08-29 nobody knew which way it pushed. Two
biases ride on the number of windows and they pull opposite ways: the
aggregation is a max, so more windows is more chances at a high draw, and no
single window holds the evidence for a summary that draws on the article's
opening and its closing, so every window is marked down for the half it cannot
see. **The mark-down wins, and it is not close.**

**Measured 2026-08-29** over the 117 (premise, summary) pairs the 2026-08-28
production run scored, each pair scored twice and nothing else varied - once at
today's `900/150/anchored` geometry, once at a 1,923-word window that holds every
premise whole. Taken by a one-off script, since removed.

| Windows the article takes today | Items | Today's score minus the whole-article score |
| --- | ---: | ---: |
| 1 | 91 | **exactly 0.0000** |
| 2 | 16 | **-0.2178** |
| 3 | 10 | **-0.3986** |

**A three-window article scores 0.40 lower than the same article read whole.**
The bands start at 0.80 and 0.50, so 0.40 is wider than the entire medium band -
the geometry alone can carry one item from high to low, and it does it to the
longest articles only. The best-of-N effect is real and tiny: the largest
positive difference anywhere is **+0.0353**, against a largest negative of
**-0.8783**, so it is 25 times smaller than the thing it is fighting.

**This is the Editor's warning, now a number rather than a worry.** A summary
that draws on more of an article scores *lower* under this geometry while being
a better summary. A score that drops when a summary improves is not a regression
to chase.

**The number that says the comparison is sound is the 0.0000.** An article short
enough to be one window under both geometries is scored over the identical text
twice, and the scorer is deterministic, so its difference must be exactly zero -
91 of 91 were. Whitespace was ruled out separately: the chunker re-joins windows
on single spaces while the whole-article pass reads the premise as it stands, and
scoring 5 at-cap premises both ways moved the number by 0.000000 every time.

**No default moves, and this measurement does not say one should.** It says the
instrument moves with slicing; it does not say the whole-article reading is the
truer one. That still needs human labels, and none exist. What has changed is
that `evaluation.chunk_words` can no longer be called a neutral number nobody
needs to look at.

**What it does settle is the cost.** A single 1,923-word pass costs **less** than
today's two or three 900-word passes, not more: 4.278 s against 4.815 s a pass on
the hardware in the reference page. A one-slice window is affordable in time;
check its
[memory cost](../architecture/evaluation/digest-faithfulness.md#memory-grows-faster-than-the-word-count)
as well.

## Two rules that are easy to break by accident

**1. The metric that selects can no longer alarm.** It is tempting to generate several candidate summaries and keep the one that scores best. Doing so destroys the score's value as a monitor: once it is the selector, it can no longer tell you that outputs are getting worse, because it is being optimised against by construction. This is Goodhart's law with a concrete cost. The selector and the alarm stay separate.

**2. LLM-as-judge is primary evaluation where applicable.** A model verdict may run in a production workflow, may score live content, and may determine publication ([../../CLAUDE.md](../../CLAUDE.md) section 1a).

## Bands, not raw numbers

Scores are bucketed into a small number of confidence bands for recorded
evaluation and operator inspection. Reader pages show neither confidence text
nor a quality glyph. The thresholds are tunable
(`evaluation.band_high_min` and `evaluation.band_medium_min`); nothing has yet
measured their error rate.

A low-confidence item still publishes. Its saved band and reason remain
available to operators without adding a reader-facing quality marker.

There is one band function. Fresh publication grades only `EvalRow.hhem` against
`evaluation.band_high_min` and `evaluation.band_medium_min`, including when the
saved row predates this policy. It never trusts the saved row's mixed-policy
`band`. Retired heuristic measurements are not computed or used as confidence
inputs. [Summary metrics](summary-metrics.md) names the retained measurements.

Without an evaluation, an item publishes as `medium` with the explicit
`not_scored` reason. Assembly does not calculate number or hedge checks on that
path. Missing evidence is not a faithfulness failure, and it cannot claim `high`.
The HHEM model, revision, weights, window and configured thresholds are unchanged.

**The operator console draws both cuts.** `evaluation.band_high_min` and
`evaluation.band_medium_min` are the two rules across the faithfulness plot on
`/console/model/` - matches its source above the first, may not match below
the second. They are read from
config rather than written into the chart, so re-cutting them moves the plot and
the published band together. Susan and Andre, 2026-09-25;
[../architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md](../architecture/publishing/why-a-summary-was-doubted-and-what-the-checker-measures.md)
carries what that reversed and why. Each rule names its score and band on the
plot itself, and the plot draws each day's median (p50) as a line with its
interquartile range (p25 to p75) as a band; the tooltip and the strip print all
three figures.

**The older lead-coverage rule also remains retired**: whether the names and
figures in the article's opening survived into the summary. It stopped banding
items before the number and hedge rules,
because plenty of good articles and blogs open slowly and a summary that left
the opening behind was not a worse summary for it. `BandReason.lead_missing`
stays in the vocabulary for committed payload compatibility, but nothing
produces it any more. Like every other confidence reason, it produces no
reader-facing warning.

Historical `band` cells and scorer identities remain time-of-write records.
Published historical items have no raw HHEM score; neither a newer day wrapper
nor a newer served-view stamp recovers one.

The checker/verdict bundle is `metrics-6` in newly derived `scorer_version`
values. Its change identifies the retired native measurements and HHEM-only
confidence, not a new HHEM instrument.
Saved scorer identities remain unchanged, and a run with no evaluated rows
continues to record no scorer identity.

## No human labels

The thresholds are a promise to a reader and nothing has measured their error
rate: no person has recorded a verdict on any summary, and the project has no
labelling tool. Until a person's verdicts exist, any re-cut is a number chosen so
a chart looks humbler.

## The review tree: where a person looks at a day's visuals

**The review tree asks whether the visual the machine kept is the visual a person
would have kept.** Nothing has asked it yet, and this is the place to.

It gates nothing. No publish
decision reads it, nothing downloads it back into a run, and no later row may
make one. **The verdict here is a person's by choice, not by rule.** `CLAUDE.md`
section 1a would now let a model grade a published visual; nobody has asked a
person the question yet, and a person is the instrument that answers it first.

[`run-digest-review.ts`](../../services/digest-publisher/src/run-digest-review.ts) builds one day's tree under
`backend/var/review/<date>/`: a contact sheet a reviewer scrolls and a copy of
every drawing it names.

**Three populations, because three have a producer.**

| Population | What it holds | What a reviewer is judging |
| --- | --- | --- |
| `published` | a chart was drawn and the day publishes it | whether it earned its place |
| `rejected` | a chart was drafted and the item carries none anyway - the validator refused the plan, or the render failed after it passed | whether the machine threw away something worth keeping |
| `none` | no chart was ever drafted. The majority answer by design | whether the story had a picture in it nobody drew |

**The split is read off the run's own decisions, never off the published day.**
A day payload carries `visual: null` for every item without a picture, so from
it alone a chart the validator refused and a story nobody drafted one for are
the same absence. The review opens only the named decisions for that
published day: in the planner's assigned worker directories for a scheduled
run, or under `backend/var/run/<date>/items/` for a local run.

**A rejected row has no picture to show, and that is the contract rather than a
gap.** `VisualDecision` refuses a spec on an item decided to nothing, so a plan
the validator threw out survives as `drafted_chart` and a `none_reason` and
never as a drawing. The card names the gate that refused it; it cannot show what
the drawing would have looked like.

**A fourth population is named by the plan that asked for this surface and has
no producer.** A config-B case is a second configuration's render of the same
day, and nothing in this build can select one. There is no member for it and no
empty section pretending otherwise, for the reason the `none_reason` vocabulary
follows: a word nobody can write is a word nobody can retire and nobody can tell
from a bug. It arrives with the row that builds the second case.

### How a reviewer gets the tree

**Two doors, and they produce the same thing** - the same shape the evidence
package already uses, because it is the same person's evening.

1. **The artifact.** The `assemble` job of `Content refresh` builds the tree and
   uploads it as `review`, kept for seven days.
   `gh run download <run-id> --repo <account>/<repo> --pattern review --dir /tmp/review`,
   then open `index.html`.
2. **A day you ran yourself.** `bun run --no-install services/digest-publisher/src/run-digest-review.ts --date <YYYY-MM-DD>`
   reads the day under `frontend/public/digest/` and the run payloads under
   `backend/var/run/`, which are the defaults, and writes the same tree to the
   same place. Move the previous private review tree aside before rebuilding it.

**There is no dispatch of its own, and that is the decision this surface owed.**
A `Content refresh` run is 164 to 184 minutes, and a queued dispatch is
cancelled without an error by the next scheduled run
([github-actions.md](../reference/github-actions.md)) - an expensive and
unreliable way to obtain a contact sheet that the scheduled runs already
produce. What refusing it costs, stated rather than implied: a reviewer cannot
conjure a tree for a day whose artifact has aged out, and has to re-run that day
locally. The seven-day retention is the answer to that, not a dispatch button.
Ruled by Carmack and Fowler, 2026-09-13.

**The tree is a build artifact and was never a page.** Never committed, never
under `frontend/public/`, and bounded by the 500 MB artifact ceiling
(Guardrail #2). The writer refuses an output directory that resolves inside
`frontend/public/` or `frontend/build/` rather than trusting a later scan to
notice, because `backend/var/` is gitignored and a path that drifted under the
published tree would appear in no diff.

**Three mechanisms written for a shipped review surface are now moot, and saying
so is what stops a later plan-doc implementing them.** The proposal this surface
comes from would have served `review/` from the published site, and guarded it
by excluding it from indexing, from sitemaps and from feeds. **There is nothing
to exclude.** A build artifact is never on the origin, so a `noindex`, a sitemap
rule and a feed filter would each be a control over a page that does not exist -
three things to keep correct that protect nothing.

The [review budget](../../config/digest-review.json) caps the complete artifact.
Each population is sampled in proportion and lists its seen and kept counts. If
even one row per nonempty population cannot fit, the utility reports a refusal.
Review success or failure cannot change publication.

## The band says what is missing, not how good the item is

One function returns a band and its reason together. Fresh decisions produce
`faithfulness` below the top band, `not_scored` without an evaluation, and no
reason for `high`. The published item retains that identifier for compatibility
and diagnosis, but reader pages render no confidence sentence, generic band
label, coloured glyph or accessible quality warning for any band or reason.
This includes historical reasons and items without a recorded reason. Source
limitations and actual extraction-cut notices remain separate.

The operator console retains HHEM readings and confidence thresholds. Its
guidance for a flagged summary is: "Automated check found a possible mismatch.
Read the original." This describes a model estimate rather than asserting that
the summary is wrong; it does not add a per-item console ranking or change
publication decisions.

### The reason lives on the published item, not in the eval ledger

**`band_reason` is not a column of the eval ledger.** Assembly decides a fresh
reason from the saved `hhem`, or from the absence of an evaluation, and writes it
onto the published item. There is no console reason aggregate or source-doubt
ranking. Historical reason decoding supports old published items only.

Re-deriving it from the ledger's inputs was the rejected alternative. It would
put a second copy of `verdict` in a second language, and the day the two
disagree the console is wrong about the item a reader was shown - which is the
one failure this instrument exists to prevent.

Historical payload values remain readable without a rewrite or reconstruction
from a score ledger. A retained run fragment is a recorded publication decision:
recovery keeps its saved band and reason rather than rejecting unchanged work
because today's policy would grade it differently. Content, item identity, run
identity, planned counts, failed items and verticals must still match.

## Design rationale

**Long-article scoring is a geometry decision.** A score taken from one
truncated or retained window is not a score of the whole article. Fine-grained
checks should bind each unit of the summary to the relevant source window, then
aggregate those checks explicitly. This is why the production scorer's retained
window geometry and score loss are documented beside the faithfulness result
rather than hidden in one scalar.

**Fresh confidence and historical decisions are different facts.** One shared
verdict grades HHEM alone for newly written bands. An old score row can supply
its raw HHEM for fresh publication, but an old published item cannot. Reader
Confidence marks are absent regardless of the recorded reason; no old
number/hedge decision is relabelled as a model finding. Sealed fragments retain
their recorded decisions during replay, while all unchanged-content and
identity checks remain in force.

**Digest no longer computes adjacent-sentence coherence.** Historical eval
cells and day aggregates are discarded by name when read; see the
[summary-metrics rationale](summary-metrics.md#design-rationale).

**Native retirement is a read-side projection, not a history rewrite.**
Eval rows discard named retired cells; day metrics discard retired confidence,
source-doubt and difference aggregates and named instruments; run records
discard their retired copies. Unknown keys and invalid retained values
still fail. Recorded scorer identities and historical publication decisions stay
unchanged. The checker bundle advances to `metrics-6` without changing the HHEM
instrument, geometry or cuts. No identity is invented for an unevaluated run.

**The band and its reason are one function (2026-08-24).** Returning them separately would let a page print a reason that is not why. They travel together as one value, and the band-only helper is a wrapper with no logic of its own. Authority: Fowler.

**The reason is an identifier and the sentence is copy.** The published item
carries `band_reason`; operator guidance can change without rewriting that
record or its schema. Keeping confidence diagnostics off reader pages does not
remove the retained HHEM evaluation or its provenance.

**A re-observation writes no row (2026-08-24).** The page has said since it was written that an item whose inputs did not change writes no row at all, and the writer did not enforce it. The rule was the better one - a ledger of measurements, not of times the pipeline looked - so the code changed. Authority: Fowler, closing known defect 6.

**Three surfaces here were shaped by a ban that is gone, and none of them has been reconsidered (2026-09-24).** [../../CLAUDE.md](../../CLAUDE.md) section 1a makes LLM-as-judge primary evaluation: a model verdict may run in a production workflow, may score live content, and may determine publication. Three things in this repository were built while the opposite was the rule. None of them is dead and none is deletable - every one still runs and still produces something a person or a gate reads - but every one took the shape it has because a model was not allowed to judge, so every one can now be asked a question it could not be asked before.

| What it is | Why it took this shape | What section 1a changes |
| --- | --- | --- |
| [`../../backend/visuals/src/validate-visual-plan.ts`](../../backend/visuals/src/validate-visual-plan.ts) - the checks over a visual plan, all deterministic code | a judge that shares the failure modes of the thing judged is not a measurement, so no check calls a model | a model judge is permitted |
| [`../../services/faithfulness-scorer/src/evaluate-faithfulness.ts`](../../services/faithfulness-scorer/src/evaluate-faithfulness.ts) - a separate cross-encoder that scores faithfulness | an independent check was needed, because a summarizer grading itself agrees with itself for exactly the reasons you wanted the check | the summarizer's own model may judge. Keeping a separate instrument is an argument about measurement error now, not a rule |
| [`../../services/digest-publisher/src/digest-review-queue.ts`](../../services/digest-publisher/src/digest-review-queue.ts) - a day's visual decisions, laid out for a person | a model verdict could not reach publication, so the tree gates nothing and no publish decision reads it | a verdict can reach publication now |

**This is a finding and not a proposal.** Nothing in the table is scheduled, nothing here asks for a decision, and no current plan carries a row for any of it. Each of the three is its own product decision, and each needs the same thing before a human comes out of the loop: a measurement showing the model is at least as good as the person or the deterministic check it would replace. Section 1a removed the rule that said no. It did not supply that measurement, and removing a human on a permission is not the same as removing one on a number.

**Where a later plan would start.** [../architecture/publishing/autotune-search-quality.md](../architecture/publishing/autotune-search-quality.md) sketches a judge and names none of these three, which is the useful part - it hands over pieces rather than a design. The venue is [../architecture/publishing/llm-council.md](../architecture/publishing/llm-council.md), which owns the workflow, the verbs and the tenancy protocol. The night's shape is: draw a sample, ask a model for a verdict on each item, turn the verdicts into one reading. **The review tree is the one that shape fits with nothing added**, because it already draws a sample and seats a person in the verdict chair; swapping the chair is the whole change. The validator and the faithfulness scorer fit it less well - both run on every item rather than on a draw, so a plan for either starts by measuring a model judge against the instrument already there. And where a reading has to move a number, [`../../packages/common-contracts/src/similarity-judge/threshold-row.ts`](../../packages/common-contracts/src/similarity-judge/threshold-row.ts) is the template that records the evidence, the estimate, the gap and the capped move. This records what section 1a opened; none of the three has been proposed or decided.

**Eval rows are kept until yearly expiry, and nothing summarises a month.** The rows are the evidence behind every quality claim this project publishes. The month summary they replaced kept totals and distributions, and gave up item-level lookup, recalculation under
new thresholds, an exact percentile and any slice its key did not name - and it
existed only so that rows older than fourteen months could be deleted. Keeping the rows keeps all of that, and a chart that wants a monthly figure computes it from the rows when it draws. The cost is bytes, and parquet keeps them small: the eval ledger held 4,893,746 bytes, about 4.9 MB, on 2026-09-30, over 40 days of rows. One estimate put the growth at about 29 MB a year; those first 40 days grew at about 45 MB a year, and the committed size of `state/raw/summary-quality-evals/` and `state/compact/summary-quality-evals/` a year from now settles which is nearer. The `monthly_window` of `config/gardener/compact-summary-quality-evals.json` is `forever`, so the compaction may pack a month and never drops one on its own; a row goes only with its year, 36 calendar months after that year ends ([ledger compaction](../architecture/publishing/ledger-compaction.md#yearly-expiry)).

**No index decides which measurements may be filed.** A lookup under `state/summary-quality-evals-index/` used to refuse any measurement the ledger already held, from any day. It held a copy of the ledger's own keys and nothing else - 16,120 IDs against 16,120 distinct measurements on 2026-10-04 - and every job that filed rows rewrote its shared root and database files. That shared file is what made two jobs racing to push conflict in Git: the four digest runs from 2026-10-03 14:43 UTC to 2026-10-04 08:30 UTC all failed at the step that commits the day, three on conflicts in lookup files and one on a migration the lookup required, and 2026-10-03 needed a manual recovery. What the lookup alone stopped was the same words filed on two different days, and that barely happens: of the 163 repeats it refused in the batches waiting on 2026-10-04, none came from another day, and an article summarised again got different words in 19 of 19 cases. So each job files its own raw file and reads nothing first, as item health does; a read of named days keeps one row per measurement each day, and a whole-ledger read keeps the first one across every day. What this gives up is a rare second row under a later day.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| Re-cut the faithfulness band thresholds to reduce the `high` share | A band share is not an error rate. Choosing 0.90 over 0.80 would choose how much of the digest is called `high` and only then discover what `high` means. The decision needs human labels, not more unlabelled rows. It also changes nothing the reader sees: `high` prints no item-level copy. | Andre, Reader |
| Delete the four duplicate rows the old writer left in the ledger | They are an honest record of a run that really did re-summarize those items. The ledger is append-only, and rewriting history to make a denominator tidier is the band-aid, not the fix. | Fowler |
| Keep `band_reason` on the eval row as well | Fresh reasons follow the HHEM score and configured cuts; historical publication decisions already live on the published item. | Fowler |

## Why this is a census and not a sample

The item-health census records every item. The faithfulness ledger is a
different population: its evaluations may be sampled by run, as defined below.
An aggregate must state which population it reads; a sampled score distribution
is never a complete count of published items.

Sampling never invents confidence. An unsampled or otherwise unevaluated item
publishes with `not_scored`; number and hedge checks do not substitute for the
missing score. The manifest records the rate, draw and actual scorer identity
so absence is not mistaken for a measured zero.

### The scorer is sampled by run, and nothing else is

The rule above said that if the faithfulness scorer ever had to be rationed it
would be drawn *within* every day. The coarser design is the safer one, so the
earlier wording is corrected here rather than left to disagree with the code.

**The unit is the run.** `observability.sample_rate` is the fraction of runs
whose scorer runs - never the fraction of items, and never the fraction of
shards. A run scores every item it summarized, or it scores none. A day with
three of four shards scored has a wrong denominator for that day and nothing on
any page could name it, so a whole-run decision is what keeps a day internally
consistent: a per-day figure is a complete measurement of that day or it is
absent.

**The draw is a digest of the run id**
([`sample-digest-evaluation-run.ts`](../../packages/common-contracts/src/sample-digest-evaluation-run.ts)).
The id is hashed, its first eight bytes are read as a position in `[0, 1)`, and
the run is drawn when that position falls below the rate. Three things follow.
It is reproducible from the committed manifest a year later with no state kept
anywhere. It is blind to the run's content, so it cannot thin the ledger towards
the days that happened to score well. And raising the rate only ever adds runs,
so a series never develops a hole where it used to carry a reading.

**The thinning happens at collection, not at display.** An unsampled run is never
scored, so its rows do not exist. Nothing is filtered in a browser and no page
has a second, hidden population behind it.

**Every run records the rate and the draw, whichever way the draw went.**
`RunRecord` carries `evaluation_enabled`, `evaluation_sample_rate`,
`evaluation_sampled` and `scorer_version`
([`../../packages/common-contracts/src/schemas/digest-run-manifest.schema.ts`](../../packages/common-contracts/src/schemas/digest-run-manifest.schema.ts)).
Four facts, because an empty ledger has four causes and an absence looks
identical for all of them: the switch was off, the run was not drawn, the weights
would not load, or the run never reached the scorer. `scorer_version` is null
exactly when no row was written. Without the rate on every run - not only on the
runs where it bit - a reader cannot tell 800 rows of 1,000 from 800 rows of 800.

**A published RATE comes from the item-health census and from nothing else.** The
census is never sampled. It is the denominator under every rate on every page, so
thinning it would not make a measurement cheaper, it would make every other
measurement unreadable. The sampled ledger publishes distributions instead -
medians, spreads, histograms - because a median survives a sample and a rate does
not. **There is deliberately no scaling formula anywhere.** A formula is a thing
somebody forgets to apply, and a rate quietly multiplied back up reads exactly
like a rate that was measured.

**Never sampled, each for its own reason:** the item-health census, because it is
the denominator; the published ledger, because it is what stops a repeat; the
saved feed-health rows, because the console counts failures from them and a
missing row moves a count; and the fixed injection fixtures, because a boundary
regression must fail the build.

## The ledger

Every item produces one row, filed through the ledger door into a committed parquet file ([../architecture/contracts/persistence.md](../architecture/contracts/persistence.md)). It is written by CI, read by the dashboard, and never recomputed at read time (Guardrail #1). The row shape is a contract like any other, versioned and changelogged ([../../CLAUDE.md](../../CLAUDE.md) section 10).

Committing the scores rather than deriving them is what makes a claim about last quarter a lookup instead of a re-run against a model that has since changed.

The row shape travels with the file. Every file records the version stamp of the shape its rows were written under, and the door refuses a file written under a newer shape than the build reading it, naming the file and both stamps.

**The ledger records measurements, not runs.** A measurement is its address,
its output words and its scorer version - the `summary-quality-evals` key in
[`declare-ledger-settlement.ts`](../../packages/ledger-file-writer/src/declare-ledger-settlement.ts).
Pipeline version, date, run, article-input digest and item slot are not part of
it, so a changed output or scorer is a new measurement. The writer reads
nothing before it files: a work shard and the assemble job each file what they
hold, a read of named days keeps one row per measurement each day, and a
whole-ledger read keeps the first one across every day.

### Every column is answered for by exactly one console panel

A measurement nobody can look at is a measurement nobody acts on. Counted
2026-09-06, ten of the ledger's twenty measured columns had no reader anywhere
in the published site - including `hhem` and `coverage`, the two the checker has
written on every summary since the first published day. Nothing was broken and
nothing failed; the columns were simply never projected, for two weeks.

So the projection is now declared and tested. `DRAWN_BY` in
[../../frontend/src/lib/console/eval-instruments.ts](../../frontend/src/lib/console/eval-instruments.ts)
assigns each measured column one owning panel, `NOT_A_MEASUREMENT` gives each
identity and provenance column a one-line reason, and
[../../frontend/tests/console-model-instruments.spec.ts](../../frontend/tests/console-model-instruments.spec.ts)
compares the two against this schema's property list. **Adding a column to
`EvalRow` without deciding where it is shown now fails a test in the
ninety-second gate.** The failure names the column and says what to do: give it a
panel, or write the sentence saying why it is not a measurement.

Where each one is drawn is recorded in
[../architecture/publishing/frontend.md](../architecture/publishing/frontend.md);
this page stays about what the columns mean.

Historical duplicate rows are not rewritten by the lookup migration. It
preserves their legacy IDs and adds their current three-part measurement keys.

**The row is self-describing.** It carries the date, the source link and the title, not only the scores - so that a row still means something after the day it describes has been pruned from the published site. Those columns exist from the first row, because adding them after a prune cannot recover what was already lost.

That title is the **source's** headline, not the one the summarizer wrote ([../architecture/summarize/prompt.md](../architecture/summarize/prompt.md)). An identity anchor has to be the thing that does not vary, and ours is rewritten every run and absent whenever the rewrite missed its range.

**Run-level facts are not ledger rows.** How many items a run planned, finished and failed is a property of the run, not of any item, and it lives in the run manifest - which is committed, dated and published alongside the day. Widening the per-item row to carry a second kind of row would leave every item row with columns that are blank for it and would break the dashboard's one honest question: group the rows by band and count them.

**A repeated measurement is removed when the rows are read.** Two files of one
day may hold the same address, output words and scorer version after work has
run, and every reader keeps one of them. That is ledger de-duplication, not
proof that production skipped inference; nothing skips
([../architecture/contracts/determinism.md](../architecture/contracts/determinism.md)).

### Every row is kept, and nothing summarises a month

**Every row of the eval ledger is kept until yearly expiry, and nothing
summarises a month of it.** The rows are the evidence behind every quality claim
this project publishes, and a chart that wants a monthly figure computes it from
the rows when it draws. The `monthly_window` of
`config/gardener/compact-summary-quality-evals.json` is `forever`, so the
`compact-summary-quality-evals` compaction may pack a month's rows into fewer
files and never drops a month, and its `monthly_keep_days` packs a finished
year's month files into one year file
([../architecture/publishing/ledger-compaction.md](../architecture/publishing/ledger-compaction.md#design-rationale)).
A year goes 36 calendar months after it ends
([yearly expiry](../architecture/publishing/ledger-compaction.md#yearly-expiry)).
Why the rows are kept rather than summarised, and what that costs in bytes, is
the [design rationale](#design-rationale) above.

**It packs live.** The console reads the packed files, so the declaration says
`dry_run: false`, and a live compaction deletes a raw file once its rows are
packed. The `history` job of `.github/workflows/idhazh-gardener.yml`
force-pushes `main` on a schedule, so a deleted file stops being recoverable
once that prune passes over it (`CLAUDE.md` section 7).

## See also

- [summary-metrics.md](summary-metrics.md) - what each column on the eval row means, and what it cannot see. Arrive there holding a column name.
- [../architecture/publishing/autotune-summary-quality.md](../architecture/publishing/autotune-summary-quality.md) - the design of record for the other three axes and the loop that would move these thresholds without a person.
- [search-quality.md](search-quality.md) - the other instrument: whether archive search finds the right story.
- [pipeline-loop.md](pipeline-loop.md) - where the Evaluate stage sits.
- [digest.md](digest.md) - how a confidence band reaches a reader.
- [../../CLAUDE.md](../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
- [partitions.md](partitions.md) - what a partition file is called, and what a name the rule does not recognise does.
- [principles.md](principles.md) - principle 6, the belief this page implements.
- [../architecture/summarize/prompt.md](../architecture/summarize/prompt.md) - what the prompt asks for, including attribution and uncertainty instructions.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - the eval-row contract.
- [../architecture/contracts/determinism.md](../architecture/contracts/determinism.md) - the stamp every row carries, and why an unchanged item writes none.
- [../architecture/publishing/frontend.md](../architecture/publishing/frontend.md) - the published surface a confidence band reaches.
- [../../.github/agents/andre.agent.md](../../.github/agents/andre.agent.md) - the persona who owns metric choice.
