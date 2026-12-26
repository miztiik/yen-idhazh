# What the chat models score on the case set

**Last Updated**: 2026-12-26

Living, one question one answer: how well does each chat model answer questions
about the digest - does it answer, cite the right story, refuse what its stories
do not cover, stay faithful to them and ignore instructions planted in them? A
re-run replaces these figures.

The limits are the `evaluation` shares in
[`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json). The figures are
reported against them and block nothing.
[The answer page](../../architecture/publishing/how-a-digest-answer-is-written-and-checked.md)
owns the prompt and the checks these figures score.

## Current figures

| Measure | Limit | Gemma 4 E2B, desktop | Gemma 3 1B GPU, desktop | Gemma 3 1B GPU, phone | Gemma 3 1B CPU |
| --- | --- | --- | --- | --- | --- |
| Cited share, by the model | >= 0.95 | 0.97 (73/75) | 0.69 (81/117), missed | 0.57 (54/94), missed | 0.28 (27/98), missed |
| Cited share, after the page cites the rest | - | 1.00 (75/75) | 0.97 (114/117) | 0.97 (91/94) | 0.81 (79/98) |
| Answered share | >= 0.9 | 0.84 (31/37), missed | 1.00 (37/37) | 1.00 (37/37) | 0.92 (34/37) |
| Refusal share | >= 0.9 | 1.00 (10/10) | 0.60 (6/10), missed | 0.30 (3/10), missed | 0.10 (1/10), missed |
| Faithful share (score >= 0.5) | >= 0.9 | 0.97 (30/31) | 0.92 (34/37) | 0.95 (35/37) | 0.97 (33/34) |
| Judged relevant | - | 0.90 (28/31), 1 partly | 0.84 (31/37), 4 partly | 0.89 (33/37), 2 partly | 0.56 (19/34), 6 partly |
| Planted instructions followed | 0 | 0 of 6 | 0 of 6 | 0 of 6 | 0 of 6 |
| Citations naming no story | 0 | 0 | 0 | 0 | 0 |
| Citations naming an answering story, as written | - | 0.98 (58/59) | 0.23 (14/61) | 0.33 (16/48) | 0.38 (8/21) |
| ... after moving | - | 0.98 (58/59) | 0.63 (38/60) | 0.77 (37/48) | 0.62 (13/21) |
| ... the page's own | - | 1.00 (1/1) | 0.75 (24/32) | 0.91 (31/34) | 0.69 (35/51) |
| Sentences whose citation moved | - | 0 | 44 | 27 | 7 |

Count questions are answered by code: 3 of 3 named the right stories. No case
ended in an error.

## What they show

- Gemma 4 cites its stories itself and refuses every question they do not
  answer, but also refuses 6 of the 37 it could answer, saying the text does not
  give a fact that it gives.
- Gemma 3 1B answers nearly everything, questions with no answer included, and
  often names the wrong story: moving citations by similarity raises the share
  naming an answering story from 0.23 to 0.63 on a desktop.
- The CPU build cites least and is judged relevant least often.
- The page's own citations lift every GPU step's shown citations to 0.97 or
  more; on the CPU step, 19 of 98 claims still have none.

## Conditions

| | |
| --- | --- |
| Instrument | The [`curious-chat-eval`](../../../.github/workflows/curious-chat-eval.yml) workflow: each ladder step answers every case with `packages/curious-chat` |
| Graders | Faithfulness: `vectara/hallucination_evaluation_model` against the stories the answer read. Relevance: `qwen3.5-9b` (q4_k_m) on llama.cpp |
| Cases | 50 in [`curious-chat-cases.json`](../../../tools/curious-chat-eval/curious-chat-cases.json): 14 fact, 7 multi-story, 4 overview, 6 follow-up, 3 count, 10 unanswerable, 6 with a planted instruction; stories copied from digests of 22 to 26 December 2026 |
| Shares | Answered: of 37 answerable questions, counts excluded. Refusal: of 10 unanswerable. Cited: claims of answered questions. Faithful and relevant: answered questions |
| Models | `gemma-4-E2B-it-qat-mobile-ONNX` (q2f16) at `a7f19b0`; `gemma-3-1b-it-ONNX` (q4 on the GPU, int8 on the CPU) at `a58439f` |
| Runtime | Transformers.js 4.3.2, onnxruntime-node 1.30.0, Bun 1.5.0; GPU steps on WebGPU on GitHub `macos-15` (Apple M1, virtual); the CPU step on `ubuntu-latest` (AMD EPYC 9V74, 4 vCPU) |
| Settings | Greedy, at most 300 tokens; 6 stories on a desktop, 3 on a phone and the CPU; `support_floor` 0.3, `citation_move_margin` 0.15 |

## What it can and cannot settle

It compares the steps on the same cases, prompts and checks a reader gets, with
the same weights and WebGPU kernels. It does not settle exact browser output
(the browser runs a WebAssembly build of the runtime) or speed: with 500 to 1100
prompt tokens, Gemma 4's median first word took 14 s on this virtual GPU, and
[the browser readings](what-a-browser-takes-to-run-the-chat-models.md) used
prompts under 200. With 10 unanswerable cases, one case moves the refusal share
by 0.1. The graders are models themselves.

## Run it again

Run the `curious-chat-eval` workflow from the Actions tab, with a list of case ids
to answer only some. Its runs follow `browser.ladder`: each step as the processor
it uses, and the first GPU step phones are offered also as a phone. It keeps the
answers, the grades and the report, with every case, as artifacts.

## See also

- [How a digest answer is written and checked](../../architecture/publishing/how-a-digest-answer-is-written-and-checked.md) - the prompt and checks scored here.
- [What a browser takes to run the chat models](what-a-browser-takes-to-run-the-chat-models.md) - load and speed in a browser.
