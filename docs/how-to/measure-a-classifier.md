# Measure a classifier

**Last Updated**: 2026-12-30

How `corpus/reference-dataset-1/` is built, why it is built that way, and what a
person does with it. It exists so that an accuracy figure for the article
labels means something a month after it was taken.

Labelling itself is not here. What a desk, a lens or an article kind means is
[`../concepts/classification.md`](../concepts/classification.md) and
[`../concepts/taxonomy.md`](../concepts/taxonomy.md).

## What exists today

| Piece | Where | Who runs it |
| --- | --- | --- |
| The row shape | `services/label-items/src/declare-reference-rows.ts` | nothing; it is a contract |
| The floors the set is built to | `config/idhazh.json`, block `reference_dataset` | read by the builder |
| The builder, three verbs | `services/label-items/src/build-reference-set.ts` | a person, by hand |
| The frozen set | `corpus/reference-dataset-1/` | written once, labelled 2026-09-13 |
| The labelling pass | a person, through `services/label-items/` | completed on 2026-09-13 and retained with the dataset |

## Why a frozen set rather than the archive

The committed archive grows every four hours and carries no label. A number
taken over a moving set cannot be compared with itself: the figure moves when
the classifier moves **and** when the week's news moves, and nothing on the
number says which happened. Reading the archive once an item is also a
`CLAUDE.md` Guardrail #12 breach.

So the set is drawn once, the articles are copied into it, and it does not
change. Every accuracy figure names the set and the definition text it was taken
against.

## The one rule the whole thing is built around

**No source outlet appears on both sides of the split.**

Two articles from one outlet share boilerplate, a house style and often the same
wire original. A split that separates rows rather than outlets therefore puts
near-duplicates on both sides, and every number taken on it comes out better
than the classifier is. Nothing about that failure is visible in the number.

So the unit of the split is the **registrable domain** - the name somebody
registered, read through the public suffix list, so `bbc.co.uk` stays whole and
every newsletter on `substack.com` counts as one outlet. An outlet lands wholly
on one side. The builder's `split` verb refuses to write a set where any
domain reaches both.

**A disjointness check passes on an empty set**, which is why it is never the
only check. A builder that wrote every article to `dev.txt` and left `test.txt`
empty satisfies "no domain on both sides" perfectly. The floors are what it
cannot satisfy: `reference_dataset.rows_per_split_min` rows and
`reference_dataset.domains_per_split_min` registrable domains on **each** side.

## The two splits must not overlap

The development and test sides are checked on `url_key` and registrable source
domain. A figure on the test side must not be taken on an article the development
side was tuned against. The retired training window and holdout are not inputs
to this independent builder. Clean article storage is not a training dataset
and does not change these split checks.

A near-duplicate the two collections hold under two different addresses is a
different problem, and none of these checks claims to catch it.

**There is no `train/` split.** A train split in the same directory invites
fine-tuning on the measurement set, and that contamination is silent.

## Building it

From the root of a checkout, in this order. Only `plan` reads the archive. No verb
reads a page: `split` takes the article text already under the set's `articles/`
folder, so the frozen set needs no more and a new set needs its text from a reader
built for that request.

```powershell
bun install --frozen-lockfile --cwd packages/common-contracts
bun install --frozen-lockfile --cwd tools/text-analysis-caller
bun install --frozen-lockfile --cwd services/label-items
bun run services/label-items/src/build-reference-set.ts plan --day 2026-09-01
bun run services/label-items/src/build-reference-set.ts split --extractor <reader identity>
bun run services/label-items/src/build-reference-set.ts verify
```

`split` records the reader's and the cleaner's identity on each row. Name the
reader that produced the text with `--extractor`. The cleaner's identity is read
in the same process, so no listener is needed.

A collection built from supplied addresses is scanned with
`services/label-items/src/scan-reference-articles.ts --extraction <articles.json>`.

- **`plan`** reads the days named with `--day`, drops every address the set
  already holds, and takes at most `reference_dataset.rows_per_domain_max`
  articles from each registrable domain, round-robin. Without that cap the set is
  the two largest wire services and a tail.
- **`split`** draws the split and **refuses to write anything** if any check
  above fails. It names what failed.
- **`verify`** re-runs every check over what is committed, and adds one more: the
  digest of every article file against the digest its row carries. A label is a
  reading of a text, so a text edited in place makes its label a reading of
  nothing.

`plan` reads only the days it is given (Guardrail #12). Measured 2026-09-13 on an
Intel Core i7-1265U over 23 committed days: 24,244,409 bytes, 9,278 items, 1.3
seconds. The tests are driven from `tests/fixtures/reference-dataset/`, and
`verify` reads only the frozen set.

## What the set is not a fair sample of

Stated here and on the set's own datasheet, because a number that does not carry
its caveats gets quoted without them.

- **It is what the pipeline published**, not what the feeds carried. The set
  inherits the selection rules of the historical runs that produced it.
- **The fine-tuning window at the original draw was subtracted.** Its historical
  selection rules differed from today's retained extraction and compression
  checks, so the frozen remainder is not evidence about the current selection
  policy.
- **It is one window of the news.** The articles come from the committed days
  that were in retention when it was built. A model measured on it is measured on
  that period's stories, in those languages, from those outlets.
- **Robots and paywalls removed articles from it**, and they are not removed at
  random: the outlets most likely to refuse a crawler are the ones most likely to
  be behind a paywall.

## The labelling pass, and who did it

The completed labelling pass is recorded in `corpus/reference-dataset-1/README.md`.
All 607 retained rows were labelled on 2026-09-13 against `config/taxonomy.json` version
`2026-09-12`, through the labelling tool
(`services/label-items/src/label-reference-set.ts`: `plan`, `apply`, `retire`,
`status`), which refuses any value the committed vocabulary does not name.

**Agents wrote those labels, standing in for a person, and the rows record
`labelled_by` of `human`.** Every article was read in full. What that
costs a measurement is on the set's own datasheet under "Who wrote the labels",
and it is the first thing to read before quoting a figure taken here.

Three rules bind any pass, this one and the next:

- **Labels are taken against the committed definition text**, and the row records
  which version. A label taken against last month's definition measures a
  different question.
- **The test split is opened once.** Correcting a label on the dev split is free.
  A second pass over the test split - to settle a disagreement, to apply a
  sharpened definition - turns the held-out number into a tuned one, silently and
  without anybody choosing it. When the definition text changes, every figure
  taken against the old text is marked stale rather than deleted, because the
  before-and-after is the interesting comparison.
- **`article_kind`, `stances` and `sentiment` come from `config/taxonomy.json`.**
  The 2026-09-13 pass took them from a list the labelling tool held, before the
  taxonomy carried them, so those labels were measured against a plan, not config.

Agreement between two people is reported as **Cohen's kappa** - two raters, a
nominal scale, computed per field - with the raw agreement percentage beside it
and never instead of it. On a mostly-declining scale two raters who both decline
every time reach about 80 percent raw agreement at a kappa near zero.

**No kappa exists for this set.** `second_labels` is filled on 346 rows and it is
the *same* labeller's alternative reading, which measures consistency rather than
answerability. A second, independent reader labelling 60 dev items is what
would unlock it; no current approval or receiving plan assigns that pass.

## Diagnose stance vocabulary silence on the item

One stance field returning `not_applicable` is expected: a wealth-tax article
may have no border position. An item is silent only when all five stance fields
return their decline value.

Use a blind, hand-labelled sample of 100 gate-opened items. The vocabulary is
under-labelling if the model returns all-five silence on more than 25 percent
of cleanly labelled items, or if the person writes "no value fits" on more than
10 percent of items judged political. Treat the second result as the stronger
instrument because only a person can distinguish a missing word from a correct
decline. The model is over-labelling if all-five silence falls below 15 percent,
or if labelled items average more than 2.0 live stance fields.

## What a model verdict here does and does not mean

A model verdict in this set reaches no reader and selects nothing to publish.
`CLAUDE.md` section 1a would permit both; this set does neither. What it does
mean is narrower than
the set was designed for: with both sides model-written, the completed
model-to-model comparison says
how well a small local model reproduces a large one's reading, and **it is a
ranking instrument between classifiers rather than an accuracy claim against
human judgement**. Relabelling any part of the set by hand turns that part back
into the stronger measurement.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) - Guardrail #10 for what a number owes, Guardrail #12 for the growing read, section 12 for why no test walks this set.
- [`../concepts/evaluation.md`](../concepts/evaluation.md) - how quality is measured in this project, and what a judge may not do.
- [`../../CLAUDE.md`](../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
- [`../reference/harvest-corpus-api.md`](../reference/harvest-corpus-api.md) - clean article storage, separate from this frozen measurement set.
