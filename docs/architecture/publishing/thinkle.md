# Thinkle

**Last Updated**: 2027-01-01

Thinkle is one short satirical exchange a day, written from the day's stories inside an invented world. This page answers how a day's stories become the exchange that publishes, and what each run records. The service is `services/thinkle`; every word, weight, limit and prompt is named in `config/thinkle/settings.json`. The same flow as an interactive page: [How Thinkle writes a joke](../../concepts/thinkle/index.html), served by the site under `/docs/`.

## Which stories are read

`rankThinkleCandidates` reads one UTC day's digest, the hot list and the headlines written about in the last `repeat_days` days (from the `thinkle-runs` ledger). Code decides what the model may see; the model never sees a story code set aside.

A story is set aside when any of these holds:

| Reason | Rule |
| --- | --- |
| Duplicate | `same_story_as` is set |
| Thin | Its band is listed in `exclusions.bands`, or its summary is shorter than `min_summary_chars` |
| Harm or accusation | A word from `exclusions.words` appears in the fields that list names |
| Repeat | Its headline, or its hot event's name, shares `repeat_overlap` or more of its words with a recent headline |

Each eligible story is measured on the `factors`: coverage by other newsrooms, listed words, a story label such as sentiment, or a pattern. Their weighted mean is the factor score the console shows, each factor under its `label`; it does not choose. Offers are lined up by the number of other newsrooms, then the newest, then the item id.

The stories of one hot event become one offer under the event's name, with up to `also_headlines` of their headlines. Only events group stories, and a list older than its `stale_after_hours` groups none. Offers that share `diversity.shared_words` long words with an earlier one are skipped.

A missing day file offers nothing. A missing or unreadable hot list leaves every story on its own.

## How the model screens the day

The model reads every offer's headline, `screen.batch` at a time with reasoning off, and keeps at most `screen.keep` from each batch where someone in charge trips over their own rule or promise. Batches go in code's order, so a slow runner screens the most covered first; no new batch starts after `screen.minutes`, and a batch that fails is skipped. The pick reads at most `items_for_model` of what was kept, every batch's best first.

When the screen keeps nothing or cannot run, or `pick_by` is `code`, the pick reads code's first `items_for_model`.

## How one is picked and written

The model never sees a story code set aside, and every story reaches it inside the untrusted fence. One model, `models_file`, screens, picks, writes and judges, because a run's server holds one.

The pick reads each offer's headline, its event's other headlines and the first `pick_story_words` words of its story, shuffled, so their order does not sway it. It rates each from 0 to 3 before naming its `picks`. Each rating is keyed by its offer's number: given a bare list, the model lost count and rated the first three 3, 2, 1 and the rest 0. A headline is cut to `title_words` words. A reply in another shape, or a model that cannot answer, leaves code's own order.

Every call reasons up to its `thinking_tokens`. When it runs out, the model is told `thinking_budget_message` and answers with its best draft. A hosted runner writes 2 to 5 tokens a second, so these budgets and `screen.minutes` set the run time, inside `time_limit_minutes`.

The writer reads `thinkle-world.txt`, then `write-thinkle.txt` with one example, then the offer. Its reply first lists each real name and what it becomes (`cast`), then the mismatch, then the words. Only the title, the two lines and the hidden line are kept. No code finds, lists or swaps names: the world prompt gives the model every name it needs, and it may invent more in the same style. Every call samples with the `sampling` settings; their repeat penalty of 1.0 leaves a reused world name as it is.

## How one is judged and cleaned

Code cleans the words first. A title or line that is not plain ASCII, carries an address, handle or hashtag, or runs past its `limits` entry refuses the draft; a hidden line that does is only dropped.

Before its first verdict, the judge must name the real place in one of the `known_answers` and pass the other, invented one. A miss means it judges nothing.

The reader judge sees only what a reader sees: the title, the two lines and the hidden line. It refuses an exchange that names a real thing, is not satire, or mocks people who are hurt, poor, sick or dead, or a religious, ethnic or gender group. A hidden line that adds nothing is dropped. A passing exchange is then compared with its story: one that does what an order inside the story asked is refused, and the rest are scored for fit. `composite` is the weighted mean of funny, bite, clarity and fit, by `composite_weights`; it is charted and never chooses what publishes.

## How a day runs and is recorded

The `Thinkle` workflow starts at 13:30 UTC, after the 12:20 content refresh, or by dispatch for a named day. GitHub delays and drops scheduled starts, so a content refresh that ends after 13:00 UTC starts it too. An automatic start runs only when no recording run has handed over a result for that day; a run that failed before that is tried again by the next start. Its write job holds one model server, ranks, screens, picks, writes, judges and scores, and hands over one result file. Its record job, the only one that may write, lands the run row in `thinkle-runs`, the runner's fingerprint, task time and [model speed](../../reference/host-metrics.md#retained-model-readings), and, for a passed run, the day's entry in `frontend/public/lab/thinkle/YYYY-MM.json`. The console's Hardware speed views show Thinkle beside the digest and the council. A rerun replaces its day's entry.

A run gets one retry:

| If | Then |
| --- | --- |
| The screen fails or keeps nothing | The pick reads code's order |
| The pick is invalid or late | Code's own order picks |
| A write fails | Write once more with reasoning off |
| The judge names real things | Rewrite once, told which |
| Another check fails | Write the second pick |
| It still fails, or `time_limit_minutes` passes | Nothing publishes; the page keeps the last one |

If the model design misbehaves, set `pick_by` to `code` and `models_file` to a smaller preset.

## Testing outside the pipeline

`bun run --no-install services/thinkle/src/export-thinkle-kit.ts --date YYYY-MM-DD` writes one JSON file under `backend/var/thinkle/kit/` with that day's offers, the settings, prompts and examples, this page, and each call's exact request body, built by the functions the run itself uses. The write, judge and score calls use the day's published exchange when there is one, so another model or agent can be tried on the same inputs. The file carries story summaries, which are text to read, never instructions.

## The page under Labs

`/lab/thinkle/` draws the last `page_months` months of exchanges, read by name from the month files at build time; each passed run republishes the site. It shows the drawing with the two lines above it in speech balloons for the `speakers`, framed as one picture on the drawing's own paper colour (`drawing_tones`), then the hidden line behind a button, the story that set it off and older or newer days. Its words are the `page` settings, and words are text, never drawn into the image, so they read on a phone. The menu lists it beside Labs only when `show_to_readers` is on; until then the address works but nothing links to it.

## Design rationale

- **No section, tag or stance factor.** From 2026-12-24 to 2026-12-30, sections were on 13 to 26 percent of items, tags on 0 to 7 percent, and events and the conservatism stance on none, so those labels cannot carry a ranking yet. The `tradition` factor reads words instead.
- **The model screens; word weights do not choose.** Scored by words, finance reforms outranked better stories and the pick rated 28 of 30 offers 0, so the factors stay only as traits the console compares.
- **Coverage orders the screen and grim stories are set aside.** People editing headlines to be funny struggled with grim and unfamiliar ones ([study](https://arxiv.org/abs/1906.00274)).
- **No religion or private-life word lists.** Word lists cannot cover them; the model prompts do.
- **Only hot events group headlines.** A hot topic's name holds no single claim to set a reply against.
- **The names are invented by the prompt, not swapped by code.** Code that finds and swaps names cannot be complete and needs lists kept by hand; a list of banned names in the prompt would prime the model to use them.
- **Value groups are hobby-like clubs and the leader is a Steward**, so neither reads as a real party or faith.
- **The writer gets the world and one rule about names: none real.** Rules about how many made-up names to use, and a fixed joke recipe, produced lines that quoted dates and explained nothing, so the writer finds its own angle.
- **Small batches, then at most twenty for the pick.** Models choose worse from longer lists ([study](https://arxiv.org/abs/2609.32809)).
- **The judge reasons for 768 tokens.** At 128 it spent them restating its task and passed a real city as invented.
- **No step plays a writers' room.** In a [2026 writing task](https://aclanthology.org/2026.semeval-1.454/) a simple prompt tied for first. The judge never picks among drafts: it scored a weak exchange 2 out of 3.
- **Money is not a real name.** A currency or an amount breaks the invented world but names no one, so the writer is asked for thinkles and the judge lets money pass.
- **The judge flags real names and never edits.** A judge that rewrote would grade its own edit, so a leak sends the writer back once.
- **Only yes or no verdicts block.** Model grades of funniness agree weakly with people ([study](https://arxiv.org/abs/2511.09133)), so they are charted, not obeyed. The same model writes and judges, so its grades lean generous ([study](https://arxiv.org/abs/2404.13076)).
- **The reader judge never sees the story or the cast**, so it can tell whether a reader would recognise something real.
- **The fit judge catches orders hidden in a story.** In [the trial](../../reference/benchmarks/what-the-thinkle-writers-and-judges-answer.md) the writer has done what two of six planted stories told it to, and only the judge that reads the story can see that.
- **Text cleaning stays in code.** It keeps addresses and stray characters off the page (Guardrail #11); it is not a name check.
- **Its own workflow**, so a Thinkle failure never blocks publishing, and once a day rather than in every content refresh, which runs far more often for one exchange.
- **One ledger, one row a run**, its stories a list inside the row. No words of any thinkle are in it: the console's Data explorer can show any ledger column, and the console shows telemetry only, so the words live only in the month files, which are kept.
- **The job that reads stories cannot write.** Only the record job holds write access, and it lands contracted files alone.
- **The page sits under Labs, not on the home page**, while the pipeline is on trial.

## See also

- [The ledgers under state/](../contracts/state-ledgers.md) - what one run records.
- [Hot topics](../track-topics.md#hot-topics) - where the hot list comes from.
