# What story choice finds for a digest question

**Last Updated**: 2026-12-26

Living, one question one answer: of the labelled answers to a question, how many
reach the few stories a model reads? A re-run replaces these figures.

[The story-choice page](../../architecture/publishing/how-a-reader-asks-the-digest.md#headline-words-fill-they-do-not-fuse)
decides from them that headline words fill slots rather than fuse.

## Current figures

Mean recall, `found / min(relevant, k)`, over 60 queries, with the standard
error of the mean.

| k | Meaning alone | Headline words alone | Fused | Configured (`fill`) | Fused minus meaning, paired | Fused better / same / worse |
| --- | --- | --- | --- | --- | --- | --- |
| 3 | 0.531 +/- 0.047 | 0.472 +/- 0.050 | 0.533 +/- 0.044 | 0.531 +/- 0.047 | +0.003 +/- 0.029 | 11 / 37 / 12 |
| 6 | 0.589 +/- 0.048 | 0.522 +/- 0.048 | 0.574 +/- 0.045 | 0.589 +/- 0.048 | -0.015 +/- 0.025 | 13 / 34 / 13 |

`k` is the stories one answer reads: 3 on a phone, 6 on a desktop. Transformers.js
3.8.1 and 4.3.2 gave the same figures to every printed digit.

## Conditions

| | |
| --- | --- |
| Instrument | [`frontend/scripts/measure-story-selection.ts`](../../../frontend/scripts/measure-story-selection.ts): meaning ranked by the site's search code, stories chosen by `packages/curious-chat` |
| Questions | The 60 queries and 297 judgements in [`retrieval-queries.json`](../../../tests/fixtures/search/retrieval-queries.json), each read as a question |
| Stories | The 2026-08 month index: 4086 headlines, 4084 with a vector |
| Encoder | The committed int8 MiniLM the reader's tab loads, at the tab's graph level, on the CPU |
| Settings | Similarity floor 0.35 (`assist.similarity_floor`), `fusion_k` 60, window over the whole month |
| Machine | GitHub `ubuntu-latest`: AMD EPYC 9V45, 4 vCPU, 16 GiB; Bun 1.5.0 |

## What it can and cannot settle

It compares the two rankings on descriptive questions. It does not settle
questions unlike them - a bare name or acronym, a follow-up, an overview or a
count. The labels are a lower bound, as
[search quality](../../concepts/search-quality.md) explains, and an unlabelled
right answer counts against every column alike.

## Run it again

It loads the encoder, so run it where a model may run, from `frontend/`:

```bash
npm ci
bun install --frozen-lockfile --cwd ../packages/curious-chat
bun scripts/measure-story-selection.ts
```

## See also

- [How a reader asks the digest](../../architecture/publishing/how-a-reader-asks-the-digest.md) - the code these figures measure.
- [Search quality](../../concepts/search-quality.md) - the labels and the recall rule.
