# What a browser takes to run the chat models

**Last Updated**: 2026-12-31

Living, one question one answer: how long does each ladder step take to load in
a browser, how soon does its first word arrive, and how fast does it write? A
re-run replaces these figures.

[The loading page](../../architecture/publishing/how-a-readers-browser-loads-a-chat-model.md)
owns the ladder. A desktop's first word after the warm-up must arrive within
`evaluation.desktop_first_word_ms_max` in
[`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json), 10 s.

## Current figures

Two runs of each case; the ranges cover both.

| Step | Device | First load, with the download | Load again, from the browser's cache | First word | Writing |
| --- | --- | --- | --- | --- | --- |
| `gemma-4-e2b` | Mac, virtual M1 GPU | 58 to 114 s | 44 to 59 s | 2.9 to 3.2 s | 4.2 to 8.2 tokens/s |
| `gemma-3-1b-gpu` | Mac, virtual M1 GPU | 13 to 26 s | not measured | 1.3 to 2.5 s on the first question, 0.7 to 0.9 s after | 19 to 21 tokens/s |
| `gemma-3-1b-cpu` | Linux, 4 vCPU | 10 to 15 s | 5 to 6 s | 6.5 to 9.0 s | 2.4 to 4.6 tokens/s |

Each question was a prompt of 171 to 173 tokens (three invented stories of two
sentences each and the question), answered greedily in at most 128 tokens. The
CPU step's first word grows with the prompt: it read 19 to 26 tokens a second.

## More processor threads

Measured 2026-12-31 on one `ubuntu-latest` runner (4 vCPU, AMD EPYC 7763) in
Chromium 151. The chat page asked "What is the latest news about AI?", ranked 40
stories and answered with `gemma-3-1b-cpu`. Each thread count was chosen by
setting the core count the page reads. Two runs each.

| Threads | Ranking | Answer check | Writing | Question to shown answer |
| --- | --- | --- | --- | --- |
| 1 | 10.7 to 10.8 s | 6.0 to 6.1 s | 3.6 tokens/s | 142 to 145 s |
| 2, half of this runner's cores | 5.9 to 6.4 s | 3.2 to 3.3 s | 4.5 to 4.6 tokens/s | 95 to 96 s |
| 4 | 6.6 to 7.6 s | 3.4 to 3.5 s | 3.8 to 3.9 tokens/s | 105 s |

Half the reported cores was fastest here. With the thread script blocked on
purpose, the start timed out after 20 s, the page answered on one thread and
kept to it. A laptop or phone, where half the cores can be four, is not
measured.

## Downloads

A step asked for only its text-model files, never a vision or audio file.

| Step | Files | Size |
| --- | --- | --- |
| `gemma-4-e2b` | Word table, decoder, tokenizer, chat template | 2.33 GB |
| `gemma-3-1b-gpu` | 4-bit model and tokenizer | 0.88 GB |
| `gemma-3-1b-cpu` | 8-bit model and tokenizer | 1.02 GB |

The site adds its runtime: 27 MB for a GPU step, 14 MB for the CPU step, less
over the wire with compression. The model host sent every large file to
`us.aws.cdn.hf.co`, from the CI runners and from a connection in Europe.

## What was also checked

| Case | Result |
| --- | --- |
| A GPU with no `shader-f16` that binds 1074 MB (SwiftShader) | Gemma 4 skipped, the next step offered |
| A phone's user agent | Starts at `gemma-3-1b-gpu` |
| Gemma 4's `config.json` blocked (Mac) | Fails; Gemma 3 1B on the GPU loads and answers |
| Gemma 3 1B's GPU weights blocked (SwiftShader) | Fails; the CPU step loads and answers |
| The renderer crashed during a load | Next visit: that step counts as `tab_died`, the next is offered |
| The page reloaded, or left by a site link, during a load | No mark kept; the worker ends |
| The worker fetching a host `connect-src` does not list | Refused |

## Answers, read once and not graded

Gemma 4 answered all three fixed questions correctly, though it left out half
of the first one. Gemma 3 1B on the CPU said the stories did not answer two
questions that they do answer, in every run; on the GPU it quoted stories
instead of answering the first. A graded evaluation of both models is separate
work.

## Conditions

| | |
| --- | --- |
| Instrument | A model check page that asked three fixed questions of three invented stories, built as Pages builds it, served locally and driven by Playwright on GitHub-hosted runners. The [chat page](../../architecture/publishing/how-a-reader-asks-the-digest.md#the-chat-page) has since replaced it |
| Browser | Chrome for Testing 161 (new headless); SwiftShader is its software GPU on Linux |
| Machines | `macos-15`: Apple M1 (virtual), 3 vCPU, 7 GiB. `ubuntu-latest`: 4 vCPU, 16 GiB, on AMD EPYC 7763, AMD EPYC 9V74 and Intel Xeon 6973P-C |
| Models | `gemma-4-E2B-it-qat-mobile-ONNX` at commit `a7f19b0`; `gemma-3-1b-it-ONNX` at `a58439f` |
| Library | Transformers.js 4.3.2 and the ONNX Runtime it depends on |
| Network | A data-centre connection; a home connection downloads far slower |

## What it can and cannot settle

It shows that each step loads and answers in a current Chromium, and that the
ladder steps down. It says nothing about phones, real desktop GPUs, Windows or
Linux GPU drivers, Safari, Firefox or a home network: CI's GPUs are virtual or
software.

## Candidates not in the ladder

Each build ran in the chat page as its only ladder step and answered "Summarise
the front page" and a question its stories do not cover, with thinking switched
off. Prompts were 625 to 1,317 tokens, far longer than the ladder readings above.

| Build | Runs on | Size | Load, with the download | First word | Writing | What it wrote |
| --- | --- | --- | --- | --- | --- | --- |
| Gemma 4 E2B q4f16 | Mac GPU | 3.11 GB | 136 s | 8.8 to 10.2 s | 5.3 to 9.2 tokens/s | Cited every sentence and declined |
| LFM3 1.7B q4f16 | Mac GPU | 1.09 GB | 45 s | 4.1 s | 22 tokens/s | Cited all six stories of the summary |
| LFM2.5 1.2B q4 | Mac GPU | 0.85 GB | 41 s | 8.2 to 8.5 s | 7.8 to 17 tokens/s | Opened a summary with the refusal line |
| LFM2.5 350M q4f16 | Mac GPU | 255 MB | 8 s | 0.9 s | 29 to 31 tokens/s | Refused the summary and invented a recipe |
| SmolLM2 1.7B q4f16 | Mac GPU | 1.11 GB | 73 s | 8.4 to 11 s | 5.5 to 6.3 tokens/s | Cited nothing and invented a recipe |
| SmolLM2 360M q4f16 | Mac GPU | 273 MB | 14 s | 3.9 to 4.0 s | 13 to 17 tokens/s | Copied the story block |
| SmolLM3 3B q4f16 | Mac GPU | 2.12 GB | 167 s | 35 to 46 s | 4.1 to 4.7 tokens/s | Invented accidents and a recipe |
| Granite 4.0 1B q4f16 | Mac GPU | 1.25 GB | 106 s | 8.9 to 15 s | 9.6 to 10 tokens/s | Only exclamation marks |
| LFM2.5 350M q8 | Linux CPU | 510 MB | 8 s | 16 s | 1.8 tokens/s | Refused the summary |
| LFM2.5 1.2B q8 | Linux CPU | 1.52 GB | 23 s | 48 to 56 s | 0.6 tokens/s | Opened with the refusal line, then kept writing |
| SmolLM2 360M int8 | Linux CPU | 365 MB | 7 s | 36 to 47 s | 6 to 6.9 tokens/s | Ignored the format and invented a recipe |
| Gemma 3 1B q4 | Linux CPU | 0.88 GB | 8 s | 74 to 89 s | 0.2 tokens/s | Cited and declined, far too slowly |

Each build ran once. LFM3's row is the summary alone, asked of the built chat
page with its committed model file.

## Run it again

Open `/curious-chat/` on the device, tap to download, ask a question, and save
the conversation. The export carries the load time, the first word and the
writing speed.

## See also

- [How a reader's browser loads a chat model](../../architecture/publishing/how-a-readers-browser-loads-a-chat-model.md) - the ladder these figures measure.
- [What story choice finds for a digest question](what-story-choice-finds-for-a-digest-question.md) - which stories the model reads.
