# What the similarity judge answers across hosted runners

**Last Updated**: 2026-12-27
Living, one question one answer. A re-run of this measurement replaces this page.

Does the
[similarity judge](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md)
give the same known-answer readings on every hosted runner, which prompt answers
them best, and how long does one pair take? This record backs the committed judge
preset, prompt, known-answer set and the per-pair time in
[`prepare-similarity.ts`](../../../services/content-similarity-judge/src/prepare-similarity.ts).

## Conditions

Taken 2026-12-27 on `ubuntu-latest` runners (image `ubuntu26` 20261214.36),
llama.cpp build `b13729`. Model `gemma-4-12b-it-qat-ud-q4-k-xl` served with the
judge's effective flags (16,384-token context, no RAM cache), temperature 0. CPUs:
AMD EPYC 7763 (no AVX-512), EPYC 9V74 and 9V45, Intel Xeon Platinum 8573C and
Xeon 6975P-C.

Three prompts, each at a 128- and a 512-token thought budget: the earlier wording,
a step-by-step version of its rules, and the committed one (the same rules plus an
UNCLEAR rule and three worked examples). Each setup judged 18 known-answer pairs
on two runners and 20 real pairs drawn 2026-12-20 to 2026-12-26, both summary
orders. Twelve of the 18 are the committed set.

## Readings

A known-answer pair counts when both orders on both runners give the expected
answer.

Table A - Known answers and slowest pair

| ID | Prompt | Thought | Of 18 | Of the committed 12 | Slowest pair |
| --- | --- | ---: | ---: | ---: | ---: |
| A1 | Earlier | 128 | 13 | 9 | 711 s |
| A2 | Earlier | 512 | 15 | 11 | 504 s |
| A3 | Step by step | 128 | 14 | 10 | 630 s |
| A4 | Step by step | 512 | 15 | 11 | 1011 s |
| A5 | Committed | 128 | 15 | 11 | 335 s |
| A6 | Committed | 512 | 16 | 12 | 720 s |

- At 128 tokens the thought was cut off in every reply; at 512, in about one in
  five.
- Answers matched across runners in every setup except the earlier wording at
  128 tokens, where one pair differed.
- The committed prompt at 512 tokens never agreed on a wrong answer in both
  orders: its two misses split, and a split is not used to fit a threshold.
- On the 20 real pairs, the committed prompt at 128 tokens gave the earlier
  wording's verdict on all 20; at 512 it split one that the earlier wording agreed
  YES, a product launch and an unrelated agent incident. No setup called a real
  pair UNCLEAR.
- The slowest pair depends mostly on the runner's CPU.

## What it settles

A shard budgets 711 s a pair, the slowest measured at the committed 128-token
budget: the busiest shard's 21 pairs take 249 minutes of its 305-minute window.

It does not measure accuracy on real pairs beyond the 20 compared, and 18
known-answer pairs cannot separate setups one pair apart with confidence.

## See also

- [How the content similarity judge follows its thresholds](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - the judge these readings belong to.
- [Model files](../../concepts/config/model-file.md) - what a serving preset holds and how a judge selects one.
