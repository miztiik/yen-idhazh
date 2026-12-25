# Test a small model

**Last Updated**: 2026-12-25

How do I compare small models with the production model on summaries, stances
and tags on hosted runners?

## Run it

Start the **Small model tests** workflow from the Actions page. Every field is
optional. Without them it tests the `digest_articles` articles closest to the
median length in the latest successful [digest run](../concepts/pipeline-loop.md#one-digest-run-job-by-job),
one per publisher, next to what the production model answered for each of them
in that run.

```powershell
gh workflow run small-model-tests.yml --ref main
gh workflow run small-model-tests.yml --ref main -f digest_run=123456789
gh workflow run small-model-tests.yml --ref main -f title="Harbour strike" -f text="Dock workers began a strike on Friday over pay."
```

`digest_run` names the digest run to take articles from, so a run can be
repeated on the same articles while its artifacts last (article text 14 days,
answers 7 days). A typed article is tested alone and has no production answer.
It must fit `input_max_chars` in
[config/small-model-tests.json](../../config/small-model-tests.json); a longer
one fails the run rather than being cut. The run, its artifacts and the report
page are public, so put in nothing private.

## The report page

A run on `main` replaces the page at `lab/small-model-tests/` on the published
site with its own results. A run from another branch keeps its report as an
artifact only. A run with no shard result publishes nothing, so the page keeps
the last one. The site picks the page up at its next scheduled publication.

The page reads article by article: time, tokens per second and memory per task;
then each article's summaries side by side and its stance and tags in tables,
where an answer unlike the production model's is marked. The prompts each model
got and the runner machines sit in collapsed blocks. The published page shows
only `excerpt_chars` of each article and links to the original, because the text
is the publisher's; `full.html` in the run's report download holds all of it.

The page takes its colours, type and spacing from the site's
[design tokens](../../frontend/src/styles/tokens.css), which the site build
stages beside it. The artifact copies have no tokens and show plain colours.

## What runs

The `plan` job picks the articles once. Each task (`summarize`, `stance`,
`tags`) then gets its own runner, which runs every preset in `presets` one after
another, so models are compared on the same machine. Each shard records its host
fingerprint, and each reply's time, through the
[machine APIs](../reference/host-metrics.md); those rows stay in the run and are
not added to the committed ledgers.

| Task | Prompt | Reply |
| --- | --- | --- |
| `summarize` | `config/prompts/write-digest-summary.txt` and the digest's length line | title and summary |
| `stance` | `config/prompts/small-model/judge-stance.txt` with the active stance axes from `config/taxonomy.json` | one pole or the decline value per axis |
| `tags` | `config/prompts/small-model/pick-tags.txt` with the active tags | true or false per tag |

The production model writes its summary and stances in one call that also labels
the article, and tags come from its embedding matcher, not from a prompt. A typed
article's summary request has no length line.

The article goes only in the user turn, inside the same untrusted-text markers
the digest uses. Each reply is held to the task's JSON schema by the runtime and
checked again after it arrives.

## Read the results

The report page shows each task's time (read from Task Performance) and tokens
per second beside the production model's. The run summary adds, per task and
model:

- load time and peak memory of the model process
- the runtime's own benchmark of prefill and decode tokens per second, only when
  `engine_benchmark` is set; it is off because it adds minutes to every run
- median time to first reply text and decode tokens per second on the test articles
- how many replies matched the schema, followed by every reply

A schema-valid reply can still be wrong: read the replies before drawing a
conclusion about quality. Speeds move with the runner's processor, which the
table names. The production model ran on the digest's own runners beside other
work, so its times are not a like-for-like speed comparison.

## Change the models

Add a preset under `config/models/` with a `small_model` block, then list it in
`presets`. No source edit is needed. See
[serving a small model](../architecture/serve-small-model.md).

## See also

- [Serving a small model](../architecture/serve-small-model.md) - the API the tests call.
- [GitHub Actions](../reference/github-actions.md) - every workflow and its trigger.
