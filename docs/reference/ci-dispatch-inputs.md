# Dispatch inputs

**Last Updated**: 2026-12-20

What shape a `workflow_dispatch` input has to have, which shapes exist, and what
checks each one. One of them decides a published address, which is why the list
is closed rather than open. The workflows that take these inputs are in
[github-actions.md](github-actions.md).

## Every dispatch input has a shape, and one of them decides a published address

A `workflow_dispatch` form is free text unless somebody constrained it. Fifteen
workflows declare 56 dispatch inputs between them. Until 2026-08-27 one of
those was constrained by nothing at all, and it was the one that decides where
a day is published.

**`digest.yml`'s `date` is an assertion, not a source.** It was the expensive
input: it became the day's directory, artifact paths, commit messages and
`--date` arguments, and `2026-8-27`, `2026/08/27`, `2026-13-45` and a trailing
space all read as a date to a person while publishing the day to an address the
site never looks at. Every later step now takes the planner's UTC day, and a
dispatched value only has to match it, so a mistake stops the run before any
work instead of costing a digest nobody sees.

**This is a correctness boundary, not a privilege boundary.** `digest.yml`
carries `permissions: contents: write`, and only a dispatch reaches the form, so
whoever fills it in can already commit to `main` by hand. The pattern is worth
having because the mistake is silent, not because the person is untrusted.

The `controls` step of the `plan-feed-ingestion` job reads the value, after the
empty-string default resolves, and stops the run unless it is blank or a real UTC
day equal to the planner's. A schedule passes no inputs and the planner's own day
is used. The month and the day are bounded as well as counted, because
`2026-13-45` is not a day.

The value arrives as `DISPATCH_DATE` in the step's `env` rather than pasted into
the script. A pasted value is text before it is a value, so a pattern written
under the paste is reading a script the input has already edited.

### Three shapes, and a closed list

Every one of the 64 inputs is one of three things. This is a maintained
documentation inventory; tests do not read workflow files to discover or verify
these declarations.

| Shape | What it means | Inputs |
| --- | --- | --- |
| Enumerated | `type: choice` with an option list, or `type: boolean`. GitHub renders a menu or a checkbox and no other value can be submitted. | 19 |
| Read by name | The value never lands in a script. It reaches a step as an environment variable, or the program reads it from the dispatch payload, and the program that reads it decides what it means. | 42 |
| Matched | The workflow matches the value against an anchored pattern before anything acts on it. | 3 |

Examples of each shape, not every input:

- **Enumerated** - `backfill.commit`,
 `digest.faithfulness`,
 `idhazh-gardener.force`,
 `idhazh-pipeline-tests.faithfulness`.
- **Read by name** - `backfill.days`, `digest.date`, `digest.article_limit`,
 `digest.shards`, `candidate_models_file` on
 `idhazh-pipeline-tests.yaml`. That value becomes a
 file path, so the step resolves it and proves it sits inside `config/` rather
 than matching its spelling, then asserts every field it republishes is one
 bare word.
- **Matched** - `model-guardrails-canaries.date`,
 `drift.recent_days`, `drift.baseline_days`.

**`digest.article_limit` makes a short test run of the full pipeline.** Blank,
which is what every scheduled run passes, plans the full day exactly as before.
A whole number of at least 1 makes the planner select at most that many articles,
best first, replacing `curate_articles.article_limit` for this invocation. The planner reads
the value as `ARTICLE_LIMIT` and refuses one that is not a positive whole number.
The articles it does plan are published like any other run's, so a test run on
today's date adds to today's digest.

**`digest.shards` fixes the worker count only when it is filled in.** Blank, which
is what every scheduled run passes and what a manual dispatch passes by default,
leaves the count to the planner, which derives it from what it selected
([partitioning](../architecture/sources/feed-partitioning.md#allocation-and-persistence)).
A whole number from `partition.min_shards` to `partition.max_shards` in
`config/feed-ingest-plan.json` fixes it instead. The input is free text because a
menu cannot submit a blank option. The planner reads the value as `SHARDS` and
refuses anything that is not a whole number inside those bounds before it collects
an article, so a bad value fails the planner job and no worker starts. A short test
run sets `digest.article_limit` alone: a few selected articles derive a small
worker count.

**Independent Digest dispatches use exact archive references.** Digest Plan has
the same `date`, `shards`, `faithfulness` and `article_limit` controls but no Git
delivery. Digest Work accepts only `plan`. Assembly recovery defaults to
`source: retained` with `source_run`; `source: handoff` instead accepts `plan`
and `work`. `check_only` defaults to true in both modes. Each reference is one
JSON object with decimal string `run_id` and `artifact_id`, a positive integer
`attempt`, and a lowercase `archive_sha256` without the `sha256:` prefix.
Copy the complete reference from the producing run summary.

**`candidate_models_file` selects a model configuration for pipeline tests.**
The repository, commit, filename, digest, byte count, alias and quantisation
come from that file under `config/models/`; the workflow validates its path and
does not accept copied model fields.

**`idhazh-pipeline-tests.faithfulness` switches the scorer on for every runner.**
It is a checkbox, off by default, and random mode alone reads it: the scorer is a
second model download per runner and these runs check execution. The one value
feeds both the preparation action and the work command's flag, so the two cannot
disagree.

`drift.yml` was the other one worth fixing. Its two window sizes were pasted
into a Python program inside the step, so a value that is not a number was a
value the program was built from. They now arrive through `env` and the program
reads them with `os.environ`. That step also gained the `set -euo pipefail`
every other step in the repository starts with, so a crash inside the comparison
now turns the step red instead of passing through `tee` as a success and
skipping the issue step on `if: success`.

### Inline shell is not linted

`ruff` and `mypy` stop at Python, and no linter reads the shell a workflow
writes inline: a `run:` body is a string inside YAML, not a file. CI lints the
workflow files with the shell and Python checkers off
([why](../how-to/run-the-gates.md#workflow-file-lint)), and no test executes
their `run:` bodies. Hosted runs remain the place where GitHub executes those
declarations.

CI ran `shellcheck` over `.github/scripts/*.sh` in the gates job until
2026-09-23. Removing the last shell file also removed `shellcheck`, its
`shellcheck-py` dev dependency and the empty glob. The directory now holds a
TypeScript helper, which is outside that shell check
([repository-layout.md](repository-layout.md)).

## See also

- [github-actions.md](github-actions.md) - which workflows take these inputs, and when each runs.
- [ci-model-runtime.md](ci-model-runtime.md) - the model ref a dispatch input may name, and where the production one is written.
- [../how-to/run-the-gates.md](../how-to/run-the-gates.md) - the checks that still run in CI.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #11 on why an input that reaches a URL is a closed list.
