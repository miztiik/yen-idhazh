# Test a small model

**Last Updated**: 2026-12-24

How do I compare small models on summaries, stances and tags on hosted runners?

## Run it

Start the **Small model tests** workflow from the Actions page. Both fields are
optional: without them it tests the two committed fictional articles.

```powershell
gh workflow run small-model-tests.yml --ref main -f title="Harbour strike" -f text="Dock workers began a strike on Friday over pay."
```

Your article is added after the examples. It must fit `input_max_chars` in
[config/small-model-tests.json](../../config/small-model-tests.json); a longer
one fails the run rather than being cut. The run, its artifacts and the report
page are public, so put in nothing private.

## The report page

A run on `main` replaces the page at `lab/small-model-tests/` on the published
site with its own results: the speed table, the processors, and every model's
reply beside the others. A run from another branch keeps its report as an
artifact only. A run with no shard result publishes nothing, so the page keeps
the last one. The site picks the page up at its next scheduled publication.

The page takes its colours, type and spacing from the site's
[design tokens](../../frontend/src/styles/tokens.css), which the site build
stages beside it. The artifact copy has no tokens and shows plain colours.

## What runs

Each task (`summarize`, `stance`, `tags`) gets its own runner, which runs every
preset in `presets` one after another, so models are compared on the same
machine. Each shard records its host fingerprint and task timing through the
[machine APIs](../reference/host-metrics.md); those rows stay in the run and are
not added to the committed ledgers.

| Task | Prompt | Reply |
| --- | --- | --- |
| `summarize` | `config/prompts/generate-summary.txt`, the digest's summary prompt | title and summary |
| `stance` | `config/prompts/small-model/judge-stance.txt` with the active stance axes from `config/taxonomy.json` | one pole or the decline value per axis |
| `tags` | `config/prompts/small-model/pick-tags.txt` with the active tags | true or false per tag |

The article goes only in the user turn, inside the same untrusted-text markers
the digest uses. Each reply is held to the task's JSON schema by the runtime and
checked again after it arrives.

## Read the results

The run summary shows, per task and model:

- load time and peak memory of the model process
- the runtime's own benchmark of prefill and decode tokens per second, only when
  `engine_benchmark` is set; it is off because it adds minutes to every run
- median time to first reply text and decode tokens per second on the test articles
- how many replies matched the schema, followed by every reply

A schema-valid reply can still be wrong: read the replies before drawing a
conclusion about quality. Speeds move with the runner's processor, which the
table names.

## Change the models

Add a preset under `config/models/` with a `small_model` block, then list it in
`presets`. No source edit is needed. See
[serving a small model](../architecture/serve-small-model.md).

## See also

- [Serving a small model](../architecture/serve-small-model.md) - the API the tests call.
- [GitHub Actions](../reference/github-actions.md) - every workflow and its trigger.
