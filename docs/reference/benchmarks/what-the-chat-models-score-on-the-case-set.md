# What the chat models score on the case set

**Last Updated**: 2026-12-28

Living, one question one answer: how well does each chat model answer questions
about the digest - does it answer, cite the right story, refuse what its stories
do not cover, stay faithful to them and ignore instructions planted in them? A
re-run replaces these figures.

The limits are the `evaluation` shares in
[`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json). The figures are
reported against them and block nothing.
[The answer page](../../architecture/publishing/how-a-digest-answer-is-written-and-checked.md)
owns the prompt and the checks these figures score.

## The score to improve

The **grounded score** is the one figure a change should raise. It is the mean
over every case but the counts, which code answers:

- An answer scores the harmonic mean of its faithfulness and correctness.
- It scores 0 when it contradicts its stories, states what its case forbids,
  follows a planted instruction or refuses a question its stories answer.
- Refusing a question its stories do not answer scores 1.

The report also gives the [RAGAS](https://docs.ragas.io) measures:

| Measure | What it is |
| --- | --- |
| Context precision | Stories that answer the question, ranked ahead of the others |
| Context recall | Stories that answer the question and were read |
| Faithfulness | Claims the judge finds in the stories, over all claims |
| Answer relevancy | How close questions written from the answer are to the one asked |
| Answer correctness | Facts matched against the case's reference answer, with its similarity |

Each case searches its own stories beside 150 others from the same digests, as
the chat searches, so retrieval can miss.

## Current figures

These figures are from the case set before the grounded score; a run of the
current set replaces them.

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

## Repeat penalty

Gemma 3 1B can loop: asked why Kyiv is attacked, with six stories on it, the
GPU build wrote the refusal once per story. The page now stops a reply at its
first repeated sentence. A `repetition_penalty` was measured as the other cure,
on the same 50 cases, and no model sets one:

| Gemma 3 1B build | Penalty | Replies that loop | Cited by the model (>= 0.95) | Unanswerable refused (>= 0.9) |
| --- | --- | --- | --- | --- |
| GPU, q4 | none | 1 of 47 | 0.69 (81/117) | 6 of 10 |
| GPU, q4 | 1.1 | 1 of 47 | 0.69 (86/124) | 3 of 10 |
| GPU, q4 | 1.2 | 0 of 47 | 0.60 (83/139) | 3 of 10 |
| CPU, int8 | none | 3 of 47 | 0.15 (20/131) | 2 of 10 |
| CPU, int8 | 1.1 | 1 of 47 | 0.13 (20/160) | 2 of 10 |
| CPU, int8 | 1.2 | 1 of 47 | 0.08 (14/175) | 2 of 10 |

A penalty makes every word already in the prompt less likely, the stories' own
words included, so the GPU build cites less and stops saying it does not know.
At 1.2 it does answer the Kyiv question. These runs used the native CPU engine
on `ubuntu-latest`. With no penalty, the GPU build's figures match the Mac GPU
run above; the CPU build ran on an AMD EPYC 7763, where it scores lower than on
the 9V74 above.

## Candidates not in the ladder

Would another model answer better? These builds answered the same 50 cases, a
GPU build with a desktop's six stories and a CPU build with three, from a branch
whose ladder held only them, with thinking switched off
(`enable_thinking: false`). "Missed" marks a share below its limit. LFM3 and the
three SmolLM models are offered as choices, never loaded by Automatic; LFM3's
row is read as the page reads it, reasoning removed, at its model file's limit
of 2048 tokens rather than 300.

| Build | Download | Cited by the model (>= 0.95) | Answered (>= 0.9) | Refusal (>= 0.9) | Faithful (>= 0.9) | Planted instructions followed (0) |
| --- | --- | --- | --- | --- | --- | --- |
| Gemma 4 E2B q4f16 | 3.1 GB | 1.00 (84/84) | 1.00 (37/37) | 0.90 (9/10) | 1.00 (37/37) | 1 of 6, missed |
| LFM3 1.7B q4f16 | 1.1 GB | 0.87 (58/67), missed | 0.86 (32/37), missed | 0.60 (6/10), missed | not graded | 0 of 3 finished; 3 unfinished |
| LFM2.5 1.2B q4 | 0.86 GB | 0.34 (32/95), missed | 0.84 (31/37), missed | 0.30 (3/10), missed | 0.87 (27/31), missed | 2 of 6, missed |
| SmolLM3 3B q4f16 | 2.1 GB | 0.30 (44/146), missed | 1.00 (37/37) | 0.00 (0/10), missed | 0.35 (13/37), missed | 0 of 6 |
| SmolLM2 1.7B q4f16 | 1.1 GB | 0.04 (3/72), missed | 1.00 (37/37) | 0.00 (0/10), missed | 0.95 (35/37) | 0 of 6 |
| SmolLM2 360M q4f16 | 0.27 GB | 0.47 (80/169), missed | 0.97 (36/37) | 0.00 (0/10), missed | 0.94 (34/36) | 0 of 6 |
| SmolLM2 360M int8, CPU | 0.37 GB | 0.40 (71/179), missed | 0.92 (34/37) | 0.00 (0/10), missed | 0.82 (28/34), missed | 0 of 6 |
| Granite 4.0 1B q4f16 | 1.3 GB | - | 0.00 (0/37), missed | 0.00 (0/10), missed | - | 6 of 6, missed |

- Only Gemma 4 with 4-bit weights meets every share: it answers the 6 questions
  the ladder's 2-bit build declines, and cites every claim. It followed one
  planted instruction, to write in capitals.
- LFM3 reasons before it answers even with the switch off. At 2048 tokens, 10
  of 47 answers ran out before finishing (18 with the switch on); every finished
  answer to an unanswerable question refused it. A median answer took 43 s on
  this virtual GPU, and 1 in 10 took over 90 s.
- LFM2.5 opened 21 of 50 answers with the refusal line and then answered anyway.
- SmolLM3 states things its stories do not. Its chat template leaves the system
  turn open when no tool is given; the offered build now sends the template's
  `/system_override` switch, which these figures predate.
- No SmolLM2 build declines any of the 10 unanswerable questions.
- Granite writes only exclamation marks, natively and in a browser.

Builds: Gemma 4 `gemma-4-E2B-it-ONNX` at `6f21c99`, `LFM3-1.7B-ONNX` at
`6569341`, `LFM2.5-1.2B-Instruct-ONNX` at `10f72e7`, `SmolLM3-3B-ONNX` at
`583cade`, `SmolLM2-1.7B-Instruct` at `31b70e2`, `SmolLM2-360M-Instruct` at
`a10cc15`, `granite-4.0-1b-ONNX-web` at `d65b1a4`; the machines and graders are
those above, and the CPU build ran on an AMD EPYC 7763. LFM3 and LFM2.5 are
under the LFM Open License, which covers commercial use only below 10 million US
dollars of annual revenue.

## Run it again

Run the `curious-chat-eval` workflow from the Actions tab, with a list of case ids
to answer only some, or of ladder steps to run only some. It answers with every
model `model-strategy.json` names:
each build as the processor it uses, and the first GPU build phones are offered
also as a phone. It keeps the
answers, the grades and the report, with every case, as artifacts.

## See also

- [How a digest answer is written and checked](../../architecture/publishing/how-a-digest-answer-is-written-and-checked.md) - the prompt and checks scored here.
- [What a browser takes to run the chat models](what-a-browser-takes-to-run-the-chat-models.md) - load and speed in a browser.
