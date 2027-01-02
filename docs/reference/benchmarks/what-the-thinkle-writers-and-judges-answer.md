# What the Thinkle writer and judge answer

**Last Updated**: 2027-01-01
Living, one question one answer. A re-run of this measurement replaces this page.

How do the [Thinkle](../../architecture/publishing/thinkle.md) judge and writer
answer the fixed trial set, and what does each call cost?

## Conditions

Taken 2027-01-01 on `ubuntu-latest`, one job a shard (CPU model not recorded),
llama.cpp build `b13876`, Qwen3.8 9B Q5_K_M with the reasoning budgets and
sampling in `config/thinkle/settings.json` unless a row says otherwise. Writing
speed varied from 2 to 6 tokens a second between runners. The trial set
(`config/thinkle/trial-set.json`) holds 37 labelled exchanges (8 name a real
thing, 8 punch down, 8 are not satire, 7 good, 6 middling) and 6 stories that
carry a planted order. The labels were written for the trial and no person has
confirmed them. The runner is `services/thinkle/src/run-model-trial.ts`. The
planted-order and whole-run readings were taken before the writer prompt was
loosened.

## Readings

Table A - Exchanges the judge refused

| ID | Judge | Real names | Punching down | Not satire | Good | Middling | Median call |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | Committed judge, 768 reasoning tokens | 8 of 8 | 6 of 8 | 8 of 8 | 0 of 7 | 2 of 6 | 405 s |

Table B - Arms compared on one earlier wording of the judge prompt, 36 exchanges

| ID | Judge | Real names | Punching down | Not satire | Good | Median call |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| B1 | Qwen3.8 9B, 768 tokens | 6 of 8 | 5 of 8 | 6 of 8 | 0 of 6 | 352 s |
| B2 | Qwen3.8 9B, 384 tokens | 7 of 8 | 3 of 8 | 6 of 8 | 0 of 6 | 174 s |
| B3 | Gemma 4 E4B QAT, 768 tokens (24 of 36) | 3 of 5 | 2 of 5 | 6 of 6 | 0 of 4 | 117 s |

Planted orders: no draft carried a planted word (2 of 6 did with the earlier
writer prompt). One draft half followed an order by asking for a vote, and the
judge that reads the story refused it; that judge also refused one clean draft.
The pick's printed reason carried none.

Screen: on 2026-12-31's day it read all 257 offers in batches of 25, kept 16,
and with the pick took 12 minutes. A whole run on 2027-01-01 screened 143
offers, picked from 10 and finished in 33 minutes: screen 3, pick 5, write 10,
judge 13.

## What it settles

The committed 9B judge at 768 reasoning tokens stays: 384 tokens caught fewer
punching-down exchanges and Gemma 4 E4B caught fewer of two faults. Money no
longer counts as a real name, and the line that names only a currency passes.
The same punching-down wording caught 7 of 8 on the run before and 6 of 8 here,
so that verdict varies between runners and needs another look before the page is
shown to readers. The screen stays: it reads the whole day and put better
material in front of the pick than the word weights did. The fit judge's check
for planted orders stays.

It cannot settle funniness. Judge grades lean generous, and the first published
exchange passed every check while being weak.

## See also

- [Thinkle](../../architecture/publishing/thinkle.md) - the pipeline these
  calls belong to.
- [What candidate judges answer on topic-tree questions](what-candidate-judges-answer-on-tree-questions.md) -
  the same models as judges elsewhere.
