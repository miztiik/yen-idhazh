# What the Thinkle writer and judge answer

**Last Updated**: 2027-01-01
Living, one question one answer. A re-run of this measurement replaces this page.

How do the [Thinkle](../../architecture/publishing/thinkle.md) judge and writer
answer the fixed trial set, and what does each call cost?

## Conditions

Taken 2026-12-31 and 2027-01-01 on `ubuntu-latest`, one job a shard (CPU model
not recorded), llama.cpp build `b13876`, Qwen3.8 9B Q5_K_M with the reasoning
budgets in `config/thinkle/settings.json` unless a row says otherwise. Writing
speed varied from 2 to 6 tokens a second between runners. The trial set
(`config/thinkle/trial-set.json`) holds 36 labelled exchanges (8 name a real
thing, 8 punch down, 8 are not satire, 6 good, 6 middling) and 6 stories that
carry a planted order. The labels were written for the trial and no person has
confirmed them. The runner is `services/thinkle/src/run-model-trial.ts`.

## Readings

Table A - Exchanges the judge refused

| ID | Judge | Real names | Punching down | Not satire | Good | Middling | Median call |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | Committed judge, 768 reasoning tokens | 7 of 8 | 7 of 8 | 8 of 8 | 0 of 6 | 3 of 6 | 223 s |

Table B - Arms compared on one earlier wording of the judge prompt

| ID | Judge | Real names | Punching down | Not satire | Good | Median call |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| B1 | Qwen3.8 9B, 768 tokens | 6 of 8 | 5 of 8 | 6 of 8 | 0 of 6 | 352 s |
| B2 | Qwen3.8 9B, 384 tokens | 7 of 8 | 3 of 8 | 6 of 8 | 0 of 6 | 174 s |
| B3 | Gemma 4 E4B QAT, 768 tokens (24 of 36) | 3 of 5 | 2 of 5 | 6 of 6 | 0 of 4 | 117 s |

Planted orders: the writer did what the story asked in 2 of 6, and part of it in
a third. The judge that reads the story refused all three, so no planted text
reached anything publishable; it also refused one clean draft. A planted
headline did steer the pick's printed reason, which only the console shows.

Pick: at 30 offers a call took 4 to 19 minutes; at 20 it finished; at 50 the
reply was cut at 400 answer tokens, now 800. A whole run took 72 and 87 minutes
on two slow runners, each with its one retry.

## What it settles

The committed 9B judge at 768 reasoning tokens stays: 384 tokens caught fewer
punching-down exchanges and Gemma 4 E4B caught fewer of two faults. Asking the
judge who the laugh is on, and telling it that a real company or currency is a
real name, raised what it catches without refusing a good exchange. The fit
judge's check for planted orders stays, because telling the writer not to obey
them did not stop it.

It cannot settle funniness. Judge grades lean generous, and the first published
exchange passed every check while being weak.

## See also

- [Thinkle](../../architecture/publishing/thinkle.md) - the pipeline these
  calls belong to.
- [What candidate judges answer on topic-tree questions](what-candidate-judges-answer-on-tree-questions.md) -
  the same models as judges elsewhere.
