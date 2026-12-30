# What five judges answer on near-line pairs

**Last Updated**: 2026-12-30
Living, one question one answer. A re-run of this measurement replaces this page.

Asked YES or NO with a reason, what do the five candidate judges answer on pairs
near the fold line, and how long does one reading take? These readings inform the
choice of judge. They cannot make it without rulings on the pairs themselves.

## Conditions

Taken 2026-12-29 on `ubuntu-latest` runners (image `ubuntu26` 20261214.36.1),
llama.cpp `b13792`, 16,384-token context. CPUs: AMD EPYC 7763, 9V74 and 9V45;
Intel Xeon 6973P-C, 6975P-C, Platinum 8370C and Platinum 8573C.

The models, 128-token thought budget, 140-character reason and slice count are
those in
[`content-similarity-canary-matrix.json`](../../../config/judges/content-similarity-canary-matrix.json),
run as
[the comparison how-to](../../how-to/evaluate-content-similarity-judge.md)
describes; the trial prompt was the first YES-or-NO one, since replaced. Each model
read 210 cases once, in one order per pair: 10 known-answer
pairs (4 YES, 6 NO) and 200 pairs picked by hash from the 1,565 pairs with a
publishing score from 0.80 to 0.92 on the replayed days 2026-12-10 to 2026-12-27.
All 1,050 readings ended accepted or refused for their reason's characters. None
timed out or failed in transport.

## Readings

Table A - By the verdict each reply named, refused replies included

| ID | Judge | Refused reasons, of 210 | Known right, of 10 | Near-line YES, of 200 | Seconds a reading, median / p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| A1 | Gemma 4 12B | 0 | 7 | 92 | 135 / 304 |
| A2 | Qwen3.8 9B | 13 | 9 | 51 | 81 / 96 |
| A3 | Ornith 1.5 9B | 59 | 9 | 48 | 65 / 94 |
| A4 | Qwen3.5 9B Kimi-K3 | 24 | 8 | 20 | 129 / 189 |
| A5 | Qwen3.5 9B DeepSeek | 39 | 8 | 27 | 86 / 121 |

- All five agree on 116 of the 200 near-line pairs: 14 YES and 102 NO.
- Gemma alone said YES to a known NO pair, 3 of 6.
- The other four said NO to the known YES pair of two avalanche reports that
  give different death tolls.
- A reason often reaches the 140-character cap and stops mid-word: Ornith 175 of
  210, Kimi-K3 137, DeepSeek 86, Qwen3.8 71 and Gemma 1.
- The longest slice was Gemma's, 230 of its 290-minute capture window.

## What this cannot settle

- Which judge is right on a near-line pair.
- A speed ratio: each slice ran on whatever CPU the runner gave it.
- Whether a refused reason should count. These readings predate reason cleaning:
  a refused slot still names its verdict in `answer`.

## See also

- [Read the report and rule on pairs](../../how-to/evaluate-content-similarity-judge.md#read-the-report-and-rule-on-pairs) - scores these readings against blind rulings.
- [How the content similarity judge follows its thresholds](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - the judge these readings would change.
- [What the similarity judge answers across hosted runners](what-the-similarity-judge-answers-across-runners.md) - Gemma 4 12B's readings with the committed prompt.
