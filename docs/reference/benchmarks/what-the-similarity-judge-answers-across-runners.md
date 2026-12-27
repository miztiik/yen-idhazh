# What the similarity judge answers across hosted runners

**Last Updated**: 2026-12-27
Living, one question one answer. A re-run of this measurement replaces this page.

Does the
[similarity judge](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md)
give the same known-answer readings on every hosted runner, and how long does one
pair take? This record backs the committed judge preset and the per-pair time in
[`prepare-similarity.ts`](../../../services/content-similarity-judge/src/prepare-similarity.ts).

## Conditions

Taken 2026-12-27 on 10 `ubuntu-latest` runners (image `ubuntu26` 20261214.36),
llama.cpp build `b13726`. Model `gemma-4-12b-it-qat-ud-q4-k-xl` served with the
judge's effective flags (16,384-token context, no RAM cache), temperature 0. Each
runner read the 12 committed known-answer pairs in both orders, once with
thinking on (thought budget 128, as committed) and once with thinking off.

## Readings

Every runner matched 7 of 12 pairs against the saved key, thinking on or off. The
previous judge, Qwen3.8 9B, matched 6 of 12 on each of the 14 nights to
2026-12-26.

- Thinking off: all 10 runners gave the same answers on all 12 pairs.
- Thinking on: 11 of 12 pairs read the same everywhere. `unclear-1` read YES then
  UNCLEAR on both runners without AVX-512, and YES twice on the other eight.

Table A - Slowest pair, both orders, by CPU

| ID | CPU | Runners | AVX-512 | Thinking on | Thinking off |
| --- | --- | ---: | --- | ---: | ---: |
| A1 | AMD EPYC 9V74 | 4 | yes | 309 s | 197 s |
| A2 | AMD EPYC 9V74 | 1 | no | 427 s | 299 s |
| A3 | AMD EPYC 7763 | 1 | no | 398 s | 277 s |
| A4 | Intel Xeon Platinum 8573C | 3 | yes | 382 s | 222 s |
| A5 | Intel Xeon 6975P-C | 1 | yes | 183 s | 125 s |

## What it settles

A shard budgets 427 s a pair: the busiest shard's 21 pairs take 149 minutes of
its 305-minute window.

It does not measure accuracy on drawn pairs. Twelve known-answer pairs cannot say
whether thinking changes verdicts on real stories.

## See also

- [How the content similarity judge follows its thresholds](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - the judge these readings belong to.
- [Model files](../../concepts/config/model-file.md) - what a serving preset holds and how a judge selects one.
