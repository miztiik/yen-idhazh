# Fine-tune a summarizer

**Last Updated**: 2026-11-18

How the training corpus is built, what maintains it, and what a person does with
it. Training itself does not happen here: the runner has no GPU, 4 vCPU and a
6-hour job ceiling, so a training step in a workflow does not fit the machine
(`CLAUDE.md` Guardrail #2). Using a fine-tuned model does fit - it enters through
the same production pipeline test as any other model configuration.

## What exists today

| Piece | Where | Who runs it |
| --- | --- | --- |
| The row shape | `backend/idhazh/contracts/corpus.py` | nothing; it is a contract |
| The window's census and schedule state | `corpus/corpus.meta.json` | written by the harvest and the prune |
| The harvest and the roll | `backend/idhazh/corpus.py` | a step in the digest run |
| The four operator verbs | `backend/utilities/data_wrangler.py` | a person, on demand |
| The history prune | the `history` job of `.github/workflows/idhazh-gardener.yml` | a schedule |

## The corpus

`corpus/corpus.jsonl` is a rolling window of `finetune.corpus_rows` training
samples, one JSON object per line. Every line is one article's exchange, and no
line holds two articles.

```json
{"messages":[{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"{\"title\":...}"}],"url_key":"3f1a9c...","date":"2026-08-27","model_id":"qwen3-5-9b-q4-k-m","vertical":"energy","version":"2026-08-28"}
```

**It trains on its own.** No sidecar, no lookup, no join. `messages` is the
OpenAI chat format, which TRL, Unsloth, Axolotl and LLaMA-Factory all read with
no converter, and `datasets.load_dataset("json", data_files="corpus/corpus.jsonl")`
loads it directly. The extra columns are metadata every one of those loaders
ignores.

That is why the system prompt is written inline on every row rather than
referenced. Measured 2026-08-27 against `state/scores.csv` on `origin/main`
(2,459 scored rows over 6 days) and the 114 published items of that day: a row is
11.5 KB raw and 2.9 KB compressed, and repeating the prompt costs 1.95 MB raw per
500 rows but only 98 KB once git compresses it. Portability is worth 98 KB.

### The five columns, and the three that were cut

| Column | Why it is on the row |
| --- | --- |
| `messages` | The training column. The only one a trainer reads |
| `url_key` | Deduplication, and the holdout is a set of these |
| `date` | Drives the roll's eviction and the date-based holdout split |
| `model_id` | A distilled corpus mixes rows from two teachers |
| `vertical` | The one taxonomy field present on every item, so the only one a quota can act on |

`prompt_fingerprint` was cut because it is `sha256(messages[0])`.
`source_words` was cut because it is `len(messages[1].split)`. `written_by` was
cut because which file a row lives in already says whether a person wrote it - a
stored copy of a derivable value is a second thing that can disagree with the
first.

### The assistant turn is the published output, re-validated

Not the model's raw reply. It is rebuilt through `summarize.SummaryDraft`, the
same shape the constrained decoder is held to, and dumped in that model's field
order - `title`, `summary`. Field order is decode order under a grammar, so a
target written in sorted order would teach a sequence the decoder is not
allowed to emit. A `key_points` list sat between the two until 2026-09-24, when
the field left the pipeline.

**Those rows were stripped in place rather than left to roll out**, and the
reason is that they do not roll out. `output_digest` is recomputed over the
title and the summary alone, so the join that pairs a committed digest with its
ledger row fails for every day scored before the change: neither `backfill` nor
`refill` can rebuild one, and only a genuinely new day adds rows. Measured
2026-09-24 over the committed window: 1,542 rows in a 2,000-row window, all
1,542 carrying the dead key, and the last three harvests yielding 46 to 52 rows
a week. Clearing them by eviction alone needs about 2,000 new rows - roughly 40
harvests, about 280 days - and `tests/fixtures/reference/reference.jsonl` is
frozen, so it would never have cleared at all. The strip dropped one key from
each assistant turn and moved no other byte.

**The system prompt on those rows was left alone, and it still asks for key
points.** `messages[0]` is recorded rather than rendered - it is what the run
actually sent - so rewriting it would make the row a claim about a prompt that
was never used. The target is the opposite case: it is already re-derived
through `SummaryDraft` at harvest, so re-deriving it is what the producer itself
does. What that leaves is a prompt asking for a section the target no longer
has, on every row harvested before 2026-09-24, which is what `stats` means by
"the prompt has moved since this window was harvested". Those rows still have to
age out. `stats` is the only place that check runs; the notebook does not make
it, because it reads config as JSON and never imports the backend.

A row is dropped, never degraded, when the summary has no title, when the item
was not scored, or when its extraction-suspect or compression check fails.

### What never selects a row

`hhem`, the faithfulness score. It is the alarm this project reads a run by, and
a corpus filtered on it trains a model against its own monitor - after which the
monitor is measuring something it helped shape. The retained filter requires
`extraction_suspect` to be false and `compression` to be strictly below
`evaluation.corpus_compression_ceiling`. Its existing cutoff remains 0.75.
Retired heuristic flags and copied-text measurements do not select a row, and
there is no replacement model-score gate.

## The three verbs

| Verb | Who | When |
| --- | --- | --- |
| Harvest | CI, a step in the digest run | every `finetune.harvest_every_days` |
| Roll | CI, the same step, the same commit | the same moment |
| Prune | CI, the `history` job of `idhazh-gardener.yml`, wired to nothing | every `every_days` of `config/gardener/corpus-squash.json` |

### The harvest runs inside the digest job, and it has to

It reads the article the scorer actually read, and the only place that text
exists is the machine that just read it. `backend/var/run/<date>/items/` is
gitignored and leaves the runner as a one-day artifact, so a scheduled workflow
of its own would check out a fresh tree, find an empty directory and harvest
nothing - silently, every week, until somebody went looking.

The body can be obtained a second way, from the address rather than from the
artifact, and that is what `refill` below does. It is not an option for the
scheduled step: it costs a network round trip per item, and it returns whatever
the page serves now rather than what the scorer read.

It is still a stage that runs alone with a file in and a file out
(`CLAUDE.md` section 4):

```bash
python -m idhazh harvest --date 2026-08-28 # respects the cadence
python -m idhazh harvest --date 2026-08-28 --force # harvest now
```

### The cadence is a number, not a cron line

`finetune.harvest_every_days` defaults to 7. Changing it to 35 is one edit and
nothing else moves.

It cannot be cron, and that is mechanical rather than a preference. GitHub
Actions takes standard 5-field cron, which has no every-N-days field: `0 8 */7 * *`
fires on the 1st, 8th, 15th, 22nd and 29th and then again on the 1st, a 3-day gap
in a 31-day month. Above 31 it cannot be written at all. The harder fact, which
covers the prune too: **`on.schedule` is parsed before any step runs, so no value
in `config/` can ever reach it.** Any config-driven cadence is a due-check in a
step, and a due-check needs durable state - which is what `harvested_date` and
`last_run` in `corpus/corpus.meta.json` are.

A missed day therefore self-corrects on the next wake, and the answer does not
depend on which clock the job read.

### The roll

`finetune.corpus_rows` in, oldest out. Three properties, each one a way the naive
version loses data:

- **Oldest-first eviction** pairs with a date-trailing holdout, so a held-out row
 is by definition among the newest and can never be evicted while it is still
 held out. Without that pairing the window would quietly shrink the test set
 every week, and a comparison would run on fewer articles each month with
 nothing anywhere saying so.
- **An article already in the window keeps its original row.** A re-run of a day
 would otherwise rewrite every row it touched, and a corpus that changes when
 nothing changed cannot be reviewed by diff.
- **Order is by date then address**, never by arrival, so two runs that harvest
 the same items in a different order write the same file.

Corpus tests check which rows are kept and whether they can be read back. The
saved example checks the file format; it does not have to match the current
prompt or model. Fine-tuning settings are checked with application settings.

### The prune rewrites history, and that costs something

The `history` job of `idhazh-gardener.yml` wakes daily, reads `last_run` out of a shallow checkout with
`backend/utilities/corpus_squash_due.py`, and on 29 days out of 30 exits without
doing anything. When the `every_days` of `config/gardener/corpus-squash.json` have
passed it takes a full clone and runs `backend/utilities/corpus_history.py`: one
program that squashes every commit older than that declaration's `window`,
records the run in the meta file and force-pushes `main` with a lease on the
tip it read. If `main` moved while it was rewriting, git refuses that push and
the program squashes again on the new tip, up to `push_attempts` pushes in all;
after the last refusal it has pushed nothing. A wake that finds nothing old
enough still records the run, and pushes without force.

**The boundary is read off author dates.** The squash replays every later
commit, and a replay gives each one the day of the squash as its committer date,
so whenever `every_days` is no longer than the window, a cut read off committer
dates would find nothing at the next due wakes. The cut is 00:00 UTC on the day
`window.value` days back, and the boundary is the last commit of the unbroken run
from the root whose author dates are all at or before it, so a commit authored
long before it landed can keep extra history but never lose any.

**A stamp the due check cannot read stops the job before the clone.** A missing
key, a value that is not a day, or a file that is not JSON prints no `due` at
all, because the two errors are different sizes: a false "due" rewrites `main`
every day, and a false "not due" costs one day. A `last_run` of null is the
contract's own "never run", and is due.

**This is the only force-push in the repository** and the single exception
`CLAUDE.md` section 8 carries. It exists because the corpus commits article text
and git history is append-only: deleting a row from the window does not delete
its bytes, so the only way to bound the repository is to rewrite the range those
bytes are in. Left alone the history grows about 2.96 MB per harvest commit,
which is 154 MB a year at `harvest_every_days: 7`.

What it costs, said rather than implied:

- A squash boundary is per-commit, not per-path. The range it collapses carries
 `backend/`, `docs/` and `state/` as well as `corpus/`.
- `git blame` and `git bisect` reach back the declaration's `window` to `window`
 plus `every_days` and no further. At the committed 7 and 30 that is 7 to 37
 days.
- A commit SHA older than the boundary stops resolving, so a link to one dies.
- A clone taken before a prune has to be re-fetched.

Maintainer decision, 2026-08-28, taken over the alternative of keeping the corpus on a
branch nobody works from.

**The prune never forces over a commit it did not read.** A force push is a
whole-ref operation: it replaces the branch with whatever the prune holds, so a
commit another run pushed while the squash was running would be deleted and
nothing would record that it existed. So the push carries a lease,
`--force-with-lease=refs/heads/main:<tip>`, naming the commit the prune read
before it rewrote anything. Git replaces `main` only while origin still holds
that commit, and it checks and updates in one step, so nothing can land between
the two. Until 2026-09-29 the prune read origin's tip again just before a plain
force push, which left a gap between that read and the push.

**A refused push is followed by a new squash, not the same one.** The prune
waits `push_retry_delay_seconds`, fetches `main`, puts its own `main` there and
squashes again - the boundary, the new root, the replay, the tree check and the
record - so the other run's commits are replayed with the rest and land inside
the rewritten history. It never pushes the refused rewrite again, because that
rewrite does not hold the commit that moved `main`. It stops after
`push_attempts` pushes in all.

**The last refusal costs one wake, which is one day.** The record that says the
squash ran is written by the same run, so a refused push leaves `last_run` on
origin where it was, and `corpus_squash_due.py` calls the squash due again. The
cron wakes daily, so the next morning's wake runs it again. Nothing else
changes: the boundary is recomputed from that day, and a day of extra history is
a day of extra history.

Until 2026-09-22 the only thing holding a clash off was the cron minute, placed
in the one 266-minute window the serial digest schedule leaves idle. A gap is not
a lock - GitHub queues scheduled runs by load, and no workflow here can hold a
lock against another one. The hour still lowers the odds; the lease is what
makes losing that bet cost another squash, or at worst a day, rather than
another run's commits.

Maintainer decision, 2026-09-22; the lease and the retry are the person's ruling of
2026-09-29.

**No data is lost, only deltas.** `git checkout --orphan` at the boundary
produces a root commit holding a complete copy of the tree, and the tip holds
another - so two whole datasets are always recoverable and no `keep_generations`
knob is needed.

At the committed 30 and 7 the history holds 1 to 5 weekly harvests: 3 MB to 16 MB,
flat forever. Set both to 90 for "prune quarterly, keep a quarter"; the mechanism
does not change.

### A tag is a hole in all of that, so each one is a decision

The `history` job of `idhazh-gardener.yml` force-pushes `main` and **pushes no tags**. A tag is a ref, and a ref
keeps every commit it reaches alive whatever happens to the branch - so a tag on
a commit inside the range the prune will rewrite quietly undoes, for that commit,
the thing section 8 grants the prune its exception to achieve. Nothing fails when
it happens and no gate can see it, which is why the rule is written here rather
than enforced.

**So a tag on this repository is a deliberate anchor, named with what it holds
and why, or it is deleted.** A tag nobody decided on, and nobody wrote down, is
the second kind.

**`encoder-2026-08-22` was deleted**, with its GitHub Release. It pinned the tree
of a commit whose `corpus/` held article text, for a browser failover the
measurement of 2026-09-09 had already killed - `github.com` serves a release
asset with no `Access-Control-Allow-Origin`, refused 15 of 15. Nothing referenced
it. Measured before deleting, `git rev-list 5f1eaf60 --not origin/main` was
empty, so the cost had not arrived yet; it would have arrived the day the next
prune reached that range, which is when nobody would be looking. The reasoning
and what the deletion cost are in
[../architecture/publishing/frontend.md](../architecture/publishing/frontend.md).

**`pre-msg-rewrite-2026-08-29` is kept, and this paragraph is the record that
makes it a choice.** It anchors `f07c4169`, the commit before the repository-wide
commit-message rewrite of that day, and it is the only remaining copy of the 22
commits that range held - the prune has already rewritten past them, so deleting
the tag deletes them for good. Measured 2026-09-10: 22 commits, **494,718 bytes
of objects nothing else reaches**, spanning 2026-08-20 to 2026-08-29. **It carries
no article text**: `corpus/corpus.jsonl` and `corpus/holdout.txt` are both the
empty blob in that tree, because the harvest that filled them is the commit the
tag sits on. So the hazard the exception exists for - corpus bytes reachable for
ever in a public repository - is absent, and what it costs is half a megabyte to
keep a history the rewrite would otherwise have made unreadable. It has no expiry
and needs none; delete it when somebody wants the half megabyte more than the
history, and say so here.

**Before adding a tag, answer two questions in the commit that adds it.** What
does it hold that nothing else holds, and does the tree under it carry article
text? A tag that cannot answer the first is a bookmark and belongs in a link. A
tag that answers yes to the second needs a maintainer decision, because it is a
standing exception to section 8.

## Looking at the corpus

`backend/utilities/data_wrangler.py` has six verbs and no seventh. Routine data
movement is deliberately not among them: the harvest and the roll run on a
schedule where a failure has an alarm on it, and a local utility has none.
`backfill` and `refill` are not routine - they are replays a person runs
deliberately, through the scheduled harvest's own function.

```bash
python backend/utilities/data_wrangler.py stats
python backend/utilities/data_wrangler.py split --holdout-days 14
python backend/utilities/data_wrangler.py verify
python backend/utilities/data_wrangler.py verify --tokens
python backend/utilities/data_wrangler.py backfill --items-dir <dir>
python backend/utilities/data_wrangler.py refill --limit 200
python backend/utilities/data_wrangler.py remove --url-key <sha256> --yes
```

`backfill` and `refill` both exist to stop a corpus starting empty and filling at
one run a week. They differ in where the article body comes from, and that is the
only way they differ:

| | `backfill` | `refill` |
| --- | --- | --- |
| body comes from | a downloaded `items-*` artifact | re-fetching the source address |
| reaches back | as far as artifact retention (7 days) | every day the repository remembers |
| body is | the exact text the scorer read | whatever the page serves today |
| network | none | one round trip per item |

- **`backfill`** replays a finished run's item payloads through the same harvest
 the schedule runs - same function, same bytes, and a test asserts a backfilled
 row equals a harvested one.

 ```bash
 gh run download <run-id> --repo miztiik/yen-idhazh --pattern 'items-*' --dir /tmp/items
 python backend/utilities/data_wrangler.py backfill --items-dir /tmp/items
 ```

 Repeat per run; the roll deduplicates by `url_key`, so replaying the same run
 twice is harmless. Rows are dated by their own eval row, so one session can
 replay several days and each row still lands on the day it was produced.

 **How far back it reaches is set by `items-*` artifact retention, which is
 seven days.** Measured 2026-08-29: one run's four shards are 555,842 bytes, so
 weekly artifact volume depends on the digest schedule and the retention declared
 in the workflow; use those settings to estimate the current total.
- **`refill`** reaches everything older than that, because the committed ledger
 and the committed digest hold between them every half of a training row except
 the article body - and the body has an address. The eval ledger names the
 canonical URL, the model and the fingerprint; the day payload under
`frontend/public/digest/` holds the title and the summary.

 ```bash
 python backend/utilities/data_wrangler.py refill --limit 0 # the plan, no network
 python backend/utilities/data_wrangler.py refill --limit 200 # then do 200 of them
 ```

 With no `--limit` it queues however many rows the window still has room for.
 `--limit 0` fetches nothing and prints the plan, which is how to read what a
 session would cost before spending it.

 **Three checks are what make re-fetching safe**, and none of them is a
 guess:

 1. **The join is proved, not assumed.** `output_digest` is taken over exactly
 the title and the summary, so a published item is paired with a ledger row
 only when it recomputes to the value that row recorded. A later run that
 re-summarized the same article is dropped rather than mismatched. Measured
 2026-08-29 over the 2,791 committed ledger rows: 89 of them are exactly this
 case. **Key points were in the digested payload until 2026-09-24**, so no row
 scored before then can recompute and the refill finds nothing to join for
 those days. That break was accepted rather than migrated (maintainer, 2026-09-19):
 rewriting every committed digest is a join of its own, and the window refills
 from days written since.
 2. **Nothing about the page is reconstructed.** The body goes through the same
 extractor a run uses, so the source form is computed from the bytes that came
 back and stays `unknown` when the page cannot confirm it. Harvest from saved
 work artifacts still uses the form recorded in that `Article`. This is what
 a rebuild from an expired `evidence-*` artifact could not
 do: `EvidenceItem` carries no `source_form`, so the user turn would be a guess,
 and a guessed turn is the failure this corpus exists to prevent.
 3. **Lengths are measured again** against the body that came back. Its current
 compression ratio must clear the same corpus cutoff. This is not a claim that
 the new body still supports every published sentence; no replacement
 faithfulness or copied-text gate is applied.

 An address that has moved, gone behind a paywall or started refusing robots is
 dropped and counted by failure code. Re-running picks up whatever is still
 missing, so a long fill can be done in chunks, and the window is committed
 every 25 items so an interruption costs at most the last few fetches rather
 than the whole run.

 **What one full fill cost, measured 2026-08-29** on the 2,791-row committed
 ledger, at 1.36 s per address:

 | | |
 | --- | --- |
 | queued after the four skip rules | 1,768 |
 | bodies re-fetched | 1,729 (97.8 percent) |
 | dropped, page gone or paywalled | 39 |
 | dropped by re-measurement against the new body | 43 |
 | rows before / after | 166 / 1,852 |
 | wall clock | 26 minutes |

 The 43 are the safety argument paying for itself: pairs the original run
 passed, whose article no longer supports the published summary.

 **Size, measured on the same 1,852 rows.** 19.2 MB raw, 10,851 bytes a row;
 4.3 MB once git compresses it, 2,444 bytes a row, a 4.4x ratio. The compressed
 figure is the one that matters, because it is what each commit that rewrites
 the window adds to history, and it is what the squash's `every_days` bounds.
- **`stats`** prints the row count against the window, the date range, the word
 and target spreads, the counts per vertical and per model, how many rows a
 session would really draw, and a warning when the live prompt no longer matches
 the digest the window was harvested under. Run it before spending a session:
 the two ways a session is wasted are training on 400 rows while believing there
 were 4000, and training on rows the prompt has moved out from under.
- **`split`** writes `corpus/holdout.txt`, by date and never at random.
 Production always runs on tomorrow's news; a random split puts the same story
 from three feeds on both sides of the line and reports memorisation as success.
 Only `url_key` values are written, so no article text leaves the window.
- **`verify`** checks the escaping rule of the format offline: one physical line
 per row, every line loading, no CRLF, a final newline, no duplicate address,
 and the file re-serializing to the bytes it already holds.
- **`verify --tokens`** additionally measures tokens per row against
 `finetune.sequence_length`, using the tokenizer named by
 `models.<role>.hf_base_repo`. With `refill` it is one of the **two commands
 here that reach the network**, which is why both are operator tools and not
 tests (Guardrail #7).
- **`remove`** prints what it would delete and stops. `--yes` does it, and it
 refuses either way to take the window below `finetune.min_rows`, saying how far
 below it would land.

## The reference set

`finetune.reference_rows` ideal summaries, written by a person in their editor
with whatever expert model they have, committed as fixtures under
`tests/fixtures/reference/`. They are primarily **training targets**: a corpus
made only of our own accepted output can copy our own model's habits, including
its mistakes, and the hand-written rows are what that is corrected against.
`finetune.reference_test_rows` of them are held back and read line by line by a
person, because a test reference nobody read is not a reference.

`backend/utilities/reference_set.py` has two verbs and writes no summaries:

```bash
python backend/utilities/reference_set.py queue # sample the articles
python backend/utilities/reference_set.py check # refuse what a run would refuse
python backend/utilities/reference_set.py check --write # emit reference.jsonl
```

- **`queue`** samples articles out of the committed corpus, stratified by source
 length (each stratum a doubling of the user turn's word count,
 `CorpusRow.source_words`), source form and vertical. It keeps only rows written
 under the current prompt. It is deterministic and extends rather than replaces,
 so running it again after the corpus rolls tops the queue up instead of
 discarding an afternoon of authoring. The test slice is a proportional share of
 every stratum, not the tail.
- **`check`** holds each answer to the rail production uses - the shape the
 constrained decoder is allowed to emit - then refuses a `url_key` on both sides
 of the train/test line, and refuses an article the training window also holds.
 No length is asked of the model, so none is checked.

**The queue never carries the system prompt.** `check` re-renders it from the
live prompt when it builds the row. That is the same identity-by-construction
rule the corpus follows: a copy of the prompt on 500 lines is 1.9 MB and can
outlive a prompt edit, where a render cannot.

**One article gets one target.** The reference set and the training window must
share no `url_key`. Left overlapping, the notebook concatenates both files and
trains one article twice against two different answers - ours and the better one.
`check` fails on the overlap and prints the `data_wrangler.py remove` command
that resolves it.

The authoring session has its own brief:
[`TODO/20260829-reference-set-handover.md`](../../TODO/20260829-reference-set-handover.md).

## The knobs

All in the `finetune` block of `config/idhazh.json`, except the squash's two.

| Knob | Default | What it costs |
| --- | --- | --- |
| `teacher` | `summarizer` | a key in `models`, never a model name |
| `corpus_rows` | 2000 | storage and history: 2.9 KB compressed per row |
| `train_rows` | 1000 | GPU hours. A **ceiling**, not a demand |
| `min_rows` | 500 | nothing trains below it, and a repair refuses to cut past it |
| `harvest_every_days` | 7 | one commit each time it fires |
| `holdout_days` | 14 | rows that never train |
| `reference_rows` | 500 | human hours, once. About 2 min a drafted row |
| `reference_test_rows` | 100 | human hours, once. About 5 min a read row |
| `epochs` | 2 | GPU hours |
| `sequence_length` | 16384 | GPU memory on the training machine, quadratically in attention |

The squash's knobs are in its own declaration, `config/gardener/corpus-squash.json`,
because nothing else reads them:

| Knob | Committed | What it costs |
| --- | --- | --- |
| `every_days` | 30 | one force-push each time it fires, or a day's delay when every push found `main` moved |
| `window.value` | 7 | storage, and how far `git blame` reaches |
| `push_attempts` | 3 | one whole squash each; three fit the history job's 30 minutes only while one squash takes under about 8 minutes |
| `push_retry_delay_seconds` | 60 | job time before each squash after the first |

`train_rows` and `corpus_rows` are two knobs because they price differently: the
window costs storage, the sample costs wall-clock. Window 2000 with sample 1000
is strictly better than window 1000 with sample 1000 - the same training time,
twice the pool to sample a diverse 1000 from, at 154 MB of history a year instead
of 77 MB.

**`sequence_length` sizes the single call, and it stopped being
`--ctx-size` on the teacher entry on 2026-09-13.** A training row is a prompt
the pipeline could have sent and an answer it could have returned, and the
corpus holds single-call rows - so the sum it has to cover is 997 tokens of
prompt overhead, up to 30,238 for the longest and hardest-tokenizing article
`extract.truncation_cap_tokens` lets through, and 8,192 of answer, the response
limit the model file names: **39,427 of the
committed 49,152, or 80 percent**. The serving window is wider because it holds
the digest call, whose prompt carries the chart rules and, where they fit, the data references,
and nothing trains on that. Both windows are still asserted in
`backend/tests/contracts/` and against the cap, so a later move of the cap fails
rather than drifts - **against two sums now rather than one**, because the two
paths render different prompts.

**A training window narrower than the production cap fails silently, so the two
are asserted against one sum.** The wrangler and the notebook drop an
over-length row rather than truncate it, so a narrow window quietly costs the
training set every long article while production keeps summarizing them - a model
tuned on the short half of its own job. Dropping stays the right refusal; the
point is that nothing has to be refused.

**Nobody has measured what 49,152 costs a card, because nothing has trained
yet** (Guardrail #10). If a session runs out of memory, `SEQUENCE_LENGTH_OVERRIDE` in
the notebook lowers the window for that session and prints how many rows the
lower value dropped. That is a session's choice and not a config edit, because
the config states how long the work really is.

**Where 1000 came from, plainly.** It is derived, not measured, and from one
constraint only: a free T4 session has to finish. Estimated 1.8 h for 1000 rows
over 2 epochs. No training job has run here yet, so the figure gets corrected the
first time one does (Guardrail #10).

`hf_base_repo` sits on the `models` entry and not in `finetune`, because training
reads the safetensors repository while the pipeline reads the GGUF one. Held in
two blocks a model swap moves one string and leaves the other, and a LoRA adapter
loads onto a mismatched base without raising - so the damage would arrive later
as a quality drop nobody could attribute.

**A base swap retires every adapter trained on the old base, and it also makes
the corpus mixed-teacher.** Both are recorded rather than prevented: the
notebook stops when the resolved base is not the one production serves, and the
census in `corpus/corpus.meta.json` counts the rows by the teacher that wrote
them.

```bash
python -c "import json;print(json.load(open('corpus/corpus.meta.json'))['models'])"
```

Read it before training, not after. It already reads two ways - 1,015 rows from
the retired `qwen3-8b-q4-k-m` and 429 from `qwen3-5-9b-q4-k-m` of 1,444 - so a
model trained on it today learns mostly from a teacher that no longer serves.
That is a fact to weigh, not a refusal: the rows are still summaries the project
published. What moves the mix is time, because the roll evicts by date.

**The committed `hf_base_repo` values are unverified.** `Qwen/Qwen3.5-9B` is the
expected upstream for an `unsloth/*-GGUF` repository; nobody has confirmed it
exists or that its architecture matches. The first cell of any training notebook
resolves it and must stop loudly if it does not.

## Training a model

[`../../notebooks/finetune.ipynb`](../../notebooks/finetune.ipynb) trains a LoRA
adapter on the corpus above. Open it in Colab, set the runtime to a GPU, and run
all. It clones this repository, reads `config/idhazh.json`, and resolves
`finetune.teacher` to a base - **no model is named in it**, so a config swap
moves the notebook with it.

Four things it refuses to train on, and each one raises rather than warns:

| Refused | Why a warning would not be enough |
| --- | --- |
| The corpus holdout | Held out by date, so the model trains on the past and is measured on the future. Training on it produces a model that measures well and is worthless. |
| The reference set's test slice | The one honest measurement of the work. `reference.jsonl` carries no slice, so the notebook joins `queue.jsonl` on `url_key` to recover it. |
| A row whose assistant turn carries an injection marker | That turn is our own model's output on a stranger's web page. If an attack ever landed, the row teaches the tuned model the injected behaviour. |
| A row longer than `finetune.sequence_length` | Dropped and counted. A truncated target teaches the model to stop mid-summary. At the committed window nothing is over, so the count reads zero - it is a net, not a filter the corpus leans on. |

**The cell that matters most asserts the loss mask before a step runs.** The
median article is about six times the length of its summary, so training on the
whole sequence puts most of the gradient into learning to write other people's
news articles. The notebook builds the mask by length, decodes the span it will
learn from, and stops if that span is not the assistant turn's JSON.

**The merge and the quantise happen on your machine, not in Colab.** Merging
loads the whole model at 16-bit and wants about 16 GB of ordinary RAM against
the free tier's 12, so training would succeed and the save would die. The last
cell gives the `llama-export-lora` and `llama-quantize` commands.

`backend/tests/test_notebooks.py` holds the notebook's gates - that it parses,
that it names no model, that a leak raises, and that the mask is asserted. None
of it runs the notebook; that needs a GPU and a network.

## What is not built yet

The weights upload, the second scorer and the blind read. They are rows 7
through 10 of [`../../TODO/20260827-summarizer-fine-tuning-plan.md`](../../TODO/20260827-summarizer-fine-tuning-plan.md).
Adopting a tuned model is a Level-5 change and needs explicit approval
(`CLAUDE.md` section 6).

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) - section 8 for the force-push exception, Guardrail #2 for the runner budget that keeps training off the runner.
- [`../concepts/config.md`](../concepts/config.md) - the tunable surface.
- [`../concepts/evaluation.md`](../concepts/evaluation.md) - what retained measurements mean and why faithfulness does not select training rows.
- [`run-the-gates.md`](run-the-gates.md) - the commands behind the Definition of Done.
