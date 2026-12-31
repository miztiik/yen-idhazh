# Which judge matches the ruled same-event pairs

**Last Updated**: 2026-12-31
Living, one question one answer. A re-run of this measurement replaces this page.

Asked once whether two articles report the same event, Gemma 4 12B agrees with
54 of 60 ruled pairs, Ornith 1.5 9B with 52 and the nightly model, Qwen3.8 9B,
with 49. A model replaces the nightly one at 4 more right, so 53: only Gemma
reaches it, by 1, and it takes 3.1 times as long to read a pair. Asked again,
they score 54, 50 and 50: Gemma reaches the bar exactly, and Ornith's lead is
gone.

## Conditions

Taken 2026-12-30 and 2026-12-31 on `ubuntu-latest` runners (image
`ubuntu-26.04` 20261214.36.1), on AMD EPYC 7763, 9V74 and 9V45 and Intel Xeon
8370C, 8573C, 6973P-C and 6975P-C. GGUF models ran on llama.cpp `b13792` with a
16,384-token context; ONNX builds on transformers.js 4.4.0 over onnxruntime
1.31.1. The models, trial instructions, 128-token thought budget and
140-character reason are those in
[`content-similarity-canary-matrix.json`](../../../config/judges/content-similarity-canary-matrix.json),
run as
[the comparison how-to](../../how-to/evaluate-content-similarity-judge.md)
describes. Each reading asked one order of a pair.

The pairs were 60 ruled by a person (44 same event, 16 different), mostly from
2026-12-10 to 2026-12-27; 10 known-answer pairs (4 same, 6 different); and the
131 pairs of 2026-12-29's draw of 150 that had a filed reading, unruled. Gemma,
Qwen3.8 9B and Ornith later read the ruled and known pairs again.

## Readings

Table A - Against the ruled and known pairs; every column but "Asked again" is the first reading

| ID | Judge | Right, of 60 | Asked again | Same pairs merged, of 44 | Different pairs merged, of 16 | Known right, of 10 | Seconds a reading on an EPYC 7763 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | Gemma 4 12B | 54 | 54 | 43 | 5 | 9 | 248 |
| A2 | Ornith 1.5 9B | 52 | 50 | 38 | 2 | 9 | 68 |
| A3 | Qwen3.8 9B (nightly model) | 49 | 50 | 35 | 2 | 10 | 79 |
| A4 | Qwen3.5 9B DeepSeek | 48 | - | 33 | 1 | 9 | 144 |
| A5 | Qwen3.8 2B, ONNX | 47 | - | 38 | 7 | 9 | 52 |
| A6 | Qwen3.5 9B Kimi-K3 | 46 | - | 30 | 0 | 10 | 140 |
| A7 | Gemma 4 E2B, ONNX | 43 | - | 38 | 11 | 7 | 75 |

- Ornith's lead does not hold. First it merged 3 more same pairs than the
  nightly model and no more different ones; asked again, 2 more of each.
- All seven agree with the ruling on 26 of the 60.
- The trial instructions quote facts from 2 ruled pairs. Without them, of 58:
  Gemma 52, Ornith 50, Qwen3.8 9B 47, DeepSeek 46, Qwen3.8 2B 46, Kimi-K3 44,
  Gemma E2B 42.
- Of 212 readings repeated on a different processor, 8 changed their answer
  (7 Ornith, 1 Qwen3.8 9B); of 68 repeated on the same processor, none did. The
  other four repeated the known pairs only.

Table B - On 2026-12-29's drawn pairs, weighted to the 617,197 candidate pairs the draw stands for

| ID | Judge | Same event, of 131 | Candidate pairs that stands for | Calls same, nightly model does not / the reverse |
| --- | --- | ---: | ---: | ---: |
| B1 | The nightly job that night (other instructions, both orders) | 31, 22 unclear | 5,700 | - |
| B2 | Qwen3.8 9B (nightly model) | 28 | 4,100 | - |
| B3 | Gemma 4 E2B, ONNX | 59 | 11,100 | 31 / 0 |
| B4 | Gemma 4 12B | 56 | 10,500 | 29 / 1 |
| B5 | Ornith 1.5 9B | 51 | 8,700 | 24 / 1 |
| B6 | Qwen3.8 2B, ONNX | 37 | 6,100 | 16 / 7 |
| B7 | Qwen3.5 9B DeepSeek | 29 | 5,000 | 10 / 9 |
| B8 | Qwen3.5 9B Kimi-K3 | 26 | 4,300 | 6 / 8 |

- 63 of the 131 pairs are two reports about the US strikes on Cuba, and most
  extra merges are among them: 26 of Gemma's 29, 21 of Ornith's 24. Which judge
  is right there depends on whether a reaction to an event belongs on its card.

## What this cannot settle

- Which judge is right on a drawn pair.
- What a model would score in the nightly job, which asks each pair twice with
  other instructions.
- Why answers change across processors. Processor arithmetic on a close call is
  the likely cause; these runs did not isolate it.
- A speed ratio finer than rough: seconds are fitted across processors from each
  judge's median per processor.
- Whether an ONNX difference comes from the smaller model or its server.

## See also

- [Read the report and rule on pairs](../../how-to/evaluate-content-similarity-judge.md#read-the-report-and-rule-on-pairs) - scores readings against blind rulings.
- [How the content similarity judge follows its thresholds](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - the judge these readings would change.
- [What the similarity judge answers across hosted runners](what-the-similarity-judge-answers-across-runners.md) - Gemma 4 12B's readings with the committed prompt.
