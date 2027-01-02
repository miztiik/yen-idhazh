# Test a small model

**Last Updated**: 2027-01-02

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

A run on `main` publishes its page as
`lab/small-model-tests/YYYYMMDD-N.html`: the UTC day, then that day's next free
number. The newest page is also at `lab/small-model-tests/`. The run summary
names the number. A run from another branch keeps its report as an artifact
only. A run with no shard result publishes nothing. When a run on `main` ends
without being cancelled, the site publishes, and it keeps each numbered page for
`report_days` days.

A left rail lists the overview, each article, the prompts and the run details.
Each article has tabs: the summaries side by side; the stance and tags tables,
where an answer unlike the production model's is marked; and the source. The
published page shows only `excerpt_chars` of each article and links to the
original, because the text is the publisher's; `full.html` in the run's report
download holds all of it.

The page takes its colours, type and spacing from the console's
[design tokens](../../frontend/src/styles/tokens.css) and frame styles, which
the site build stages beside it. `full.html` embeds them, so it reads the same
from the download.

The site serves each page with the same menu every page has, and one script that
switches light and dark. A page the build cannot match keeps its own menu, and
the build logs a warning. `full.html` is not changed.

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
- median time to first reply text and decode tokens per second on the test articles
- how many replies matched the schema, followed by every reply

A schema-valid reply can still be wrong: read the replies before drawing a
conclusion about quality. Speeds move with the runner's processor, which the
table names. The production model ran on the digest's own runners beside other
work, so its times are not a like-for-like speed comparison.

## Change the models

Add a preset under `config/models/` with a `small_model` block, then list it in
`presets`. No source edit is needed. See
[serve-litert](../architecture/serve-litert.md).

## Design rationale

**Reports are numbered, found by name and have no index.** The site build never
lists a folder, because a listing grows with every report. It asks for each
day's numbers from 1, from today back `report_days`, and stops at a day's first
gap. Each report is committed under `frontend/public/`, which the publication
treats as data, so a new report never holds back the site's scheduled
publication.

**The served page runs one script.** A report's content policy blocks every
script, because the page shows model replies to text from the open web. The
theme switch needs one, so the policy the site serves allows exactly that one,
by its hash; nothing a reply contains can run. The menu is added when the site
is built rather than when the report is written, so older reports get it too.

## See also

- [serve-litert](../architecture/serve-litert.md) - the API the tests call.
- [GitHub Actions](../reference/github-actions.md) - every workflow and its trigger.