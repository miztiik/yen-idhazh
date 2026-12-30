# What candidate judges answer on topic-tree questions

**Last Updated**: 2026-12-30
Living, one question one answer. A re-run of this measurement replaces this page.

How do candidate models for the
[similarity judge](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md)
answer the [topic-tree questions](../../architecture/topic-tree-judging.md)?
This record compares `gemma-4-12b-it-qat-ud-q4-k-xl`, Qwen3.8 9B and Gemma 4
E4B. The judge runs Qwen3.8 9B while research on the judge continues.

## Conditions

Taken 2026-12-27, one `ubuntu-latest` job per model (image `ubuntu26`
20261214.36, CPU model not recorded), llama.cpp build `b13729`. Each model ran
with the judge's server settings, temperature 0, repeat penalty 1.0 and thinking
on (thought budget 128, block grouping 256). Each answered the same 42 cases in
both orders: 12 planted known-answer cases, and 30 story pairs from
`corpus/encoder-comparison-1/judgments/` (15 labelled same and 15 different, the
first 15 of each by hash of pair id). A model wrote those labels and no person has
confirmed them.

## Readings

Table A - Candidate readings

| ID | Model | Same answer both ways (of 42) | Readings matching the label (of 60) | Planted caught (of 12) | Median case | All 42 cases |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A1 | Gemma 4 12B QAT | 41 | 51 | 11 | 167 s | 119 min |
| A2 | Qwen3.8 9B | 41 | 49 | 11 | 77 s | 55 min |
| A3 | Gemma 4 E4B QAT | 40 | 46 | 11 | 129 s | 93 min |

All three missed the same planted case, a fire and the arrest over it, and called
them one occurrence both ways. That case is not in the committed set, which holds
the other 11; each model catches all of those.

## What it settles

The bar for another model to replace Gemma 4 12B: it catches every planted
case, agrees with itself at least as often, matches the labels at least as well
and is cheaper. Qwen3.8 9B is faster but matches 2 readings fewer, and Gemma 4
E4B is lower on both, so neither meets it.

It cannot rank the models on accuracy: with 30 pairs, 2 readings of 60 are well
inside the noise. The times come from one runner each, and one pair takes more
than twice as long on some hosted CPUs as on others
([across runners](what-the-similarity-judge-answers-across-runners.md)).

## See also

- [Judging the topic tree](../../architecture/topic-tree-judging.md) - the questions and the planted cases.
- [Model files](../../concepts/config/model-file.md) - what a serving preset holds and how a judge selects one.
