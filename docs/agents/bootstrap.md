# Agent Bootstrap

**Last Updated**: 2027-01-01

What to read before answering. Not a ritual - a routing table. Read the page
that owns what you are about to change, and stop.

ASCII only in agent markdown: `-`, `->`, `>=`, "section".

## Start at the change

Start at the file, the behaviour, or the failing check you were given. Material
already in front of you counts as read; re-reading it to prove you did costs the
user the answer they asked for.

Then read the one page that owns the thing you are changing.

| What you are changing | What owns it |
| --- | --- |
| A persisted shape or API message - a payload, a ledger, a config, a schema | `CLAUDE.md` Guardrail #3 and section 10, then its declared contract ([who owns what](../architecture/contracts/schemas.md)) |
| The query door running an operator-written ledger question | [`../architecture/publishing/how-the-query-door-answers-a-written-question.md`](../architecture/publishing/how-the-query-door-answers-a-written-question.md) |
| Live intraday telemetry snapshots, the orphan branch, or live overlay precedence | [`../architecture/publishing/live-telemetry.md`](../architecture/publishing/live-telemetry.md) |
| A published page | [`../concepts/design-system.md`](../concepts/design-system.md), and the surface's own code |
| Whether two items report the same event, or why one ran twice | [`../architecture/publishing/autotune-content-similarity.md`](../architecture/publishing/autotune-content-similarity.md) - the flowchart near the top is the whole rule |
| A prompt, or anything fetched text reaches | `CLAUDE.md` Guardrail #11, then `docs/architecture/summarize/` |
| Polluted-input model canaries, `services/model-guardrails`, or `model-guardrails-judge` | [`../architecture/summarize/model-guardrails-canaries.md`](../architecture/summarize/model-guardrails-canaries.md); planted pages that travel the real planner and worker, and their two routes: [`../architecture/summarize/model-guardrails-planted-canaries.md`](../architecture/summarize/model-guardrails-planted-canaries.md) |
| Adding or changing a planted canary page, or running the canary jobs and the judge on demand | [`../how-to/add-a-planted-canary.md`](../how-to/add-a-planted-canary.md), [`../how-to/run-the-model-guardrails-canaries.md`](../how-to/run-the-model-guardrails-canaries.md) |
| Which jobs one digest run has, what each reads, calls and writes, and where its measurements live | [`../concepts/pipeline-loop.md`](../concepts/pipeline-loop.md#one-digest-run-job-by-job) |
| What still runs in Python, what keeping it costs, and what would move it to TypeScript | [`../architecture/what-still-runs-in-python.md`](../architecture/what-still-runs-in-python.md) |
| Which model runs, or which settings belong to it | [`../concepts/config/model-file.md`](../concepts/config/model-file.md) |
| Serving a LiteRT model beside llama.cpp | [`../architecture/serve-litert.md`](../architecture/serve-litert.md) |
| Serving an ONNX model, or adding a build a server runs | [`../architecture/serve-onnx.md`](../architecture/serve-onnx.md) |
| Turning text into speech, voice models, or their measurements | [`../architecture/synthesize-speech.md`](../architecture/synthesize-speech.md) |
| Thinkle, the daily satirical exchange (`services/thinkle`, `config/thinkle/`) | [`../architecture/publishing/thinkle.md`](../architecture/publishing/thinkle.md) |
| The classification reference sets (`services/label-items`) | [`../how-to/measure-a-classifier.md`](../how-to/measure-a-classifier.md) |
| Narrating the day's digest, its news-reading cases, or its run summary | [`../how-to/narrate-the-digest.md`](../how-to/narrate-the-digest.md) |
| What a column on the eval row means | [`../concepts/summary-metrics.md`](../concepts/summary-metrics.md) - arrive holding the column name |
| Which model configuration the pipeline uses | [`../concepts/config/model-file.md`](../concepts/config/model-file.md) |
| Checking a model or pipeline change on the production path | [`../reference/github-actions.md`](../reference/github-actions.md#pipeline-tests) |
| A workflow, a gate, or what CI runs | [`../how-to/run-the-gates.md`](../how-to/run-the-gates.md) |
| The corpus harvester's ownership, selection, rotation, storage or publication | [`../architecture/harvest-corpus.md`](../architecture/harvest-corpus.md); exact routes and bounds stay in [`../reference/harvest-corpus-api.md`](../reference/harvest-corpus-api.md) |
| Adding a workflow that commits output, or changing its publisher | [`../architecture/publishing/committing.md`](../architecture/publishing/committing.md), especially "Adopting the publisher in another workflow" |
| Recording a workflow job's machine or elapsed time | [`../reference/host-metrics.md`](../reference/host-metrics.md) |
| What refuses a day before it is committed, or adding a rule that does | [`../architecture/publishing/what-stops-a-broken-day-being-published.md`](../architecture/publishing/what-stops-a-broken-day-being-published.md) |
| The gardener, or how a ledger's daily, monthly and yearly files are packed and dropped | [`../architecture/publishing/idhazh-gardener.md`](../architecture/publishing/idhazh-gardener.md) for how a wake runs its tasks and lands their commit, [`../architecture/publishing/ledger-compaction.md`](../architecture/publishing/ledger-compaction.md) for the compaction, [`../reference/gardener-api.md`](../reference/gardener-api.md) for the job-local service its jobs call |
| A read whose input may grow with the repository | [`../../CLAUDE.md`](../../CLAUDE.md), Guardrail #12 |
| A rough item on a to-do list that is not a plan yet | [`../how-to/take-an-item-to-plan.md`](../how-to/take-an-item-to-plan.md) - intent, then the way, then the contracts, then the sequence |
| A word you do not recognise | [`../concepts/glossary.md`](../concepts/glossary.md) for a machinery word, [`../concepts/taxonomy.md`](../concepts/taxonomy.md) for a word put on a story |
| Anything you cannot place | [`../reference/documentation-structure.md`](../reference/documentation-structure.md) says who owns what |

[`CLAUDE.md`](../../CLAUDE.md) is the contract. Read the section that bears on
the change. The whole file is not a prerequisite for a one-line fix, and
treating it as one is how a small change costs an hour.

## What every answer owes

- Plain language, the answer first (`CLAUDE.md` section 0b).
- A decision request carries options, each with its cost, and one recommendation
 (section 0c).
- A limitation named with no next move is unfinished: do it, price it, or say
 what would settle it (section 0d).
- Cite a rule where it changed the decision. A list of rules you honoured is not
 an answer, and writing one is how an answer gets longer without getting
 better.

## When a specialist is worth calling

When two defensible answers would lead to different code and the difference
matters. Not as a gate, not for coverage, and not one per surface touched. The
seven and what each one rules are in `CLAUDE.md` section 13.

## See also

- [`../how-to/take-an-item-to-plan.md`](../how-to/take-an-item-to-plan.md) - one item to a settled intent, way and contract.
- [`../how-to/author-a-plan.md`](../how-to/author-a-plan.md) - authoring a plan-doc.
- [`../how-to/execute-a-plan.md`](../how-to/execute-a-plan.md) - the execution contract.
- [`../how-to/run-the-gates.md`](../how-to/run-the-gates.md) - what to run locally and what to leave to CI.
- [`../../.github/agents/`](../../.github/agents/) - the seven persona advisors.
- [`../../CLAUDE.md`](../../CLAUDE.md) - the engineering contract; section 1 is the guardrails and section 13 the agent roster.
