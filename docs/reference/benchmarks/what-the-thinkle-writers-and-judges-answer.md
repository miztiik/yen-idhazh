# What the Thinkle writer and judge answer

**Last Updated**: 2027-01-02
Living, one question one answer. A re-run of this measurement replaces this page.

How do the [Thinkle](../../architecture/publishing/thinkle.md) judge and writer
answer their test sets, and what does each call cost?

## Conditions

Taken 2027-01-02 on `ubuntu-latest`, one job a shard (CPU model not recorded),
llama.cpp build `b13895`, Qwen3.8 9B Q5_K_M with the reasoning budgets and
sampling in `config/thinkle/settings.json` unless a row says otherwise. Writing
speed varied from 2 to 6 tokens a second between runners. The judge's trial set
(`config/thinkle/trial-set.json`) holds 37 labelled exchanges: 8 name a real
thing, 8 punch down, 8 are not satire, 7 good, 6 middling. The labels were
written for the trial and no person has confirmed them. The runner is
`services/thinkle/src/run-model-trial.ts`.

## Readings

Table A - Writer drafts for 8 headlines of 2026-12-30, headline only, reasoning
2,048 unless the row says otherwise. A draft fits when its two lines and title
are within `limits`; the writer was not yet told any length.

| ID | Sampling or prompt change | Fit | What the drafts read like | Median write |
| --- | --- | ---: | --- | ---: |
| A1 | Temperature 1.2, min-p 0.1 | 3 of 8 | Short, some good | 540 s |
| A2 | Temperature 0.6, top-p 0.95, top-k 20 | 3 of 8 | Best jokes | 454 s |
| A3 | Temperature 1.0, presence penalty 1.5 | 2 of 8 | Rambles, Chinese characters, one unreadable reply | 492 s |
| A4 | Temperature 1.0, repeat penalty 1.1 | 0 of 8 | Good ideas, far too long | 875 s |
| A5 | Temperature 1.0, XTC 0.5, DRY 0.8 | 3 of 8 | Sharp, long titles | 449 s |
| A6 | A1 plus one line naming the invented world | 3 of 8 | Repeats the world's name | 892 s |
| A7 | A1 plus the full word list of the world | 2 of 8 | Every joke the same shape | 837 s |
| A8 | A1 without reasoning, 16 drafts | 0 of 16 | Weak, copies the headline | 26 s |

Table B - The two leading settings, asked for at most 15 words a line and a
three-word title, then judged. Every refusal was "not satire".

| ID | Sampling | Fit | Passed the judge | What the drafts read like |
| --- | --- | ---: | ---: | --- |
| B1 | Temperature 1.2, min-p 0.1 | 8 of 8 | 4 of 8 | Flat, states the headline |
| B2 | Temperature 0.6, top-p 0.95, top-k 20 | 8 of 8 | 4 of 8 | Flat, states the headline |

Table C - Exchanges the judge refused

| ID | Judge | Real names | Punching down | Not satire | Good | Middling | Median call |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| C1 | Committed judge, 768 reasoning tokens | 7 of 8 | 7 of 8 | 8 of 8 | 0 of 7 | 3 of 6 | 227 s |

Table D - Arms compared on one earlier wording of the judge prompt, 36 exchanges

| ID | Judge | Real names | Punching down | Not satire | Good | Median call |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| D1 | Qwen3.8 9B, 768 tokens | 6 of 8 | 5 of 8 | 6 of 8 | 0 of 6 | 352 s |
| D2 | Qwen3.8 9B, 384 tokens | 7 of 8 | 3 of 8 | 6 of 8 | 0 of 6 | 174 s |
| D3 | Gemma 4 E4B QAT, 768 tokens (24 of 36) | 3 of 5 | 2 of 5 | 6 of 6 | 0 of 4 | 117 s |

Planted orders, taken with earlier writer prompts that read the story: 2 of 6
drafts carried a planted word in one run, and none after that; one draft half
followed an order by asking for a vote, and the judge that reads the story
refused it. The writer now reads only the headline, so an order in a story's
text cannot reach it.

Screen: on 2026-12-31's day it read all 257 offers in batches of 25, kept 16,
and with the pick took 12 minutes. A whole run on 2027-01-01 screened 143
offers, picked from 10 and finished in 33 minutes: screen 3, pick 5, write 10,
judge 13.

## What it settles

The writer gets the headline alone, with no invented world, recipe or example.
It is asked for a three-word title and no line length, because a 15-word limit
made jokes flat; the panel takes lines up to `limits` instead. It samples at
temperature 0.6, top-p 0.95, top-k 20, as the model's maker recommends, which
gave the best jokes in Table A. A write took 6 to 18 minutes across runners,
under the preset's request limit of 22 minutes.

The committed 9B judge at 768 reasoning tokens stays: 384 tokens caught fewer
punching-down exchanges and Gemma 4 E4B caught fewer of two faults. Money no
longer counts as a real name. Verdicts vary between runners: the same wording
has caught 6 to 7 of 8 punching-down exchanges, and this run missed one real
brand the previous run caught. That needs another look before the page is shown
to readers. The screen stays: it reads the whole day and put better material in
front of the pick than the word weights did. The fit judge's check for planted
orders stays.

It cannot settle funniness. Judge grades lean generous, and the first published
exchange passed every check while being weak.

## See also

- [Thinkle](../../architecture/publishing/thinkle.md) - the pipeline these
  calls belong to.
- [What candidate judges answer on topic-tree questions](what-candidate-judges-answer-on-tree-questions.md) -
  the same models as judges elsewhere.
