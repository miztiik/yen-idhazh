# What the similarity judge answers across hosted runners

**Last Updated**: 2026-12-30
Living, one question one answer. A re-run of this measurement replaces this page.

Does the
[similarity judge](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md)
answer its known-answer pairs and real pairs correctly with the committed prompt,
the same way on every hosted runner, and how long does one pair take? This record
backs the committed prompt, known-answer set and the per-pair time in
[`prepare-similarity.ts`](../../../services/content-similarity-judge/src/prepare-similarity.ts).
It was taken on Gemma 4 12B; the judge runs Qwen3.8 9B while research on the
judge continues.

## Conditions

Taken 2026-12-27 and 2026-12-28 on `ubuntu-latest` runners (image `ubuntu26`
20261214.36), llama.cpp builds `b13735` and `b13738`. Model
`gemma-4-12b-it-qat-ud-q4-k-xl` served with the judge's effective flags
(16,384-token context, no RAM cache), temperature 0, a 128-token thought budget.
CPUs: AMD EPYC 7763 (no AVX-512), EPYC 9V74 and 9V45, Intel Xeon Platinum 8573C,
Xeon 6975P-C and 6973P-C.

The committed prompt is compared with the wording before it on the 14 known-answer
pairs, the 150 pairs drawn for 2026-12-26 and the 150 drawn for 2026-12-27, both
summary orders. The earlier wording's answers for 2026-12-27 are the night's own
run, which served a 32,768-token context with a RAM cache.

## Readings

A pair's answer counts when both orders agree. A split is two different answers,
and a split is not used to fit a threshold.

Table A - Known answers, of 14

| ID | Prompt | Right | Wrong in both orders | Split |
| --- | --- | ---: | ---: | ---: |
| A1 | Earlier | 8 | 4 | 2 |
| A2 | Committed | 9 | 1 | 4 |

Table B - Drawn pairs, of 150 a day

| ID | Day | Prompt | YES | NO | Split | Same as the other prompt |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| B1 | 26Dec | Earlier | 24 | 122 | 4 | |
| B2 | 26Dec | Committed | 21 | 121 | 8 | 146 |
| B3 | 27Dec | Earlier | 23 | 116 | 11 | |
| B4 | 27Dec | Committed | 21 | 121 | 8 | 139 |

- No drawn pair was UNCLEAR in both orders under either prompt.
- Read by hand (agent labels), the committed prompt's changes on 27Dec are clearly
  right five times and never clearly wrong; one right answer became a split, and
  the rest are debatable. On 26Dec all four changes became splits.
- The committed prompt's one confident miss, and two of its splits, match a side
  mention, such as an avalanche named only after "Separately".
- A 512-token thought budget, measured on 18 known pairs with an interim wording
  that was replaced before release, scored 13 of 18, the same as 128, and took
  433 s a pair against 196 s on the same CPU. The thought was cut off in every
  reply at 128 and in 58% at 512.
- On those 18 pairs at 128 tokens, the earlier and interim wordings each gave
  identical answers on two runners.
- The slowest committed pair took 642 s, on the CPU without AVX-512.

## What it settles

A shard budgets 711 s a pair, the slowest measured on any wording at 128 tokens:
the busiest shard's 21 pairs take 249 minutes of its 305-minute window. The
topic-tree cases that share the shard are not in that budget: on 2026-12-28 they
took 100 to 193 minutes a shard and 13 of 171 were not judged in time.

It does not measure accuracy on real pairs beyond the changes read, and 14
known-answer pairs cannot separate prompts one pair apart with confidence.

## Three models with visible reasons enabled

The private canary matrix in hosted run `52371185201` wrote one `p0.json`
per model under its named `matrix-baseline` artifact. It used the committed
wording, the same 14 canaries in both orders, and llama.cpp `b13759`. All
three proved bounded thinking on the loaded weights: 128 thinking tokens,
140 characters for visible NO and UNCLEAR reasons, 16,384 context tokens and
no RAM prompt cache. Whole-reply `max_tokens` was 1,022 for Ornith and Qwen
and 1,021 for Gemma. There were no missing orders. Invalid replies count as
misses, not disagreements.

Table C - Correct pairs require both orders to match the key. Wall time excludes startup.

| ID | Model | Correct pairs | Correct orders | Wrong YES orders | Invalid orders | Median / slowest pair |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| C1 | Ornith 1.5 9B Q4_K_M | 8/14 | 17/28 | 1/28 | 4/28 | 68.5 / 87.4 s |
| C2 | Qwen3.8 9B Q5_K_M Distill | 8/14 | 17/28 | 4/28 | 0/28 | 71.2 / 90.1 s |
| C3 | Gemma 4 12B IT QAT UD Q4_K_XL | 9/14 | 22/28 | 6/28 | 0/28 | 342.6 / 430.0 s |

Ornith and Qwen ran on separate EPYC 9V45 hosts; Gemma ran on a Xeon
Platinum 8573C. These readings describe the jobs, not a controlled speed ratio.
Gemma matched every YES pair, including the revised avalanche toll, and got
2/4 UNCLEAR pairs right in both orders. Neither smaller model got an UNCLEAR
pair right in both orders; both cited the different casualty count or coverage
when rejecting the avalanche match. Qwen got all 6 NO pairs right in both
orders, versus 5 for Ornith and 3 for Gemma. Gemma led by one correct pair
overall but gave the most wrong YES answers. This screen selects a model for
prompt tests, not for production.

### What the wording changes did

The same hosted run wrote `p0.json`, `p1.json` and `p2.json` in each
`matrix-prompt-gemma` shard artifact. It held weights, reasoning, reply limits
and inputs fixed and rotated the order of the three wordings. Each case was
compared on one host, across EPYC 9V74, Xeon 6975P-C and Xeon Platinum 8370C
runners. The two synthetic tally controls are separate from the 14 canaries.

Table D - Gemma wording trials. Correct pairs require both orders to match.

| ID | Wording | Correct canaries | Correct UNCLEAR | Correct tally controls | Wrong YES orders on canaries | Median change vs original, per matched call |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| D1 | Original | 8/14 | 2/4 | 2/2 | 7/28 | Reference |
| D2 | Revised numbers can describe the same event | 9/14 | 2/4 | 2/2 | 6/28 | +5.0 s across 32 calls |
| D3 | Missing information is not a contradiction | 8/14 | 2/4 | 2/2 | 7/28 | +6.7 s across 32 calls |

Gemma got the avalanche update and both tally controls right under all three
wordings: the same collapse at over 100 then 112 deaths was YES, and two
different collapses with similar tolls were NO. The numbers edit fixed only
the unrelated recall-versus-lawsuit case; the original had already got it
right in the separate model baseline. The missing-information edit changed
no verdict, including the order-dependent decisions on layoffs and grass
fires. Neither edit met its target, so the combined version was not run.

All 96 prompt calls returned valid answers; none ended at the total reply
limit. The runtime did not supply a separate thinking token count, so this
does not measure how often thinking reached its cap. Keep the original
wording and 128-token thinking budget. The stronger next test is whether
the judge can reject a shared background mention or a separate follow-up
without losing genuine matches. The canaries alone do not justify changing
production.

## See also

- [How the content similarity judge follows its thresholds](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - the judge these readings belong to.
- [Model files](../../concepts/config/model-file.md) - what a serving preset holds and how a judge selects one.
