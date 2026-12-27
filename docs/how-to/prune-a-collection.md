# Prune a collection

**Last Updated**: 2026-12-24

How do I delete the old members of a collection, safely, without taking the
whole backlog in one go?

Two routes. The Gardener's operator command `prune-ledger-days` takes a range of
days out of a ledger the door files under `state/`. The gardener's three
collection tasks take members out of a collection GitHub holds for us. A GitHub
collection loses one member at a time; a ledger changes one file at a time, each
written whole. Every route stops at a ceiling and says where the next pass
resumes. What "atomic" means here and why a range is not one is in
[../concepts/atomic-deletes.md](../concepts/atomic-deletes.md).

## Before you start

| You need | Why |
| --- | --- |
| A clean working tree | a live pass deletes committed files, and you want the diff to be only that |
| `GITHUB_REPOSITORY` as `account/name`, and a token with `actions:write` that `gh` can find: `GITHUB_TOKEN`, or a `gh auth login` | only to run a GitHub collection task by hand; a scheduled wake has both. The Gardener never reads or prints the token; `gh` finds it |
| A run id and the full sha of the checkout | to run a Gardener task by hand, dry or live, and for a live pass on a ledger the door files: the record and each rebuilt file name them as their writer |
| The output of a dry run | it is the default, and it is the list you are agreeing to |

## Prune a collection GitHub holds

`workflow-artifacts`, `workflow-runs` and `leftover-workflow-runs` are gardener
tasks. Each is one declaration under `config/gardener/`, named for its
collection, and `.github/workflows/idhazh-gardener.yml` runs them at every wake
and lands their rows in its shards' records
([../architecture/publishing/idhazh-gardener.md](../architecture/publishing/idhazh-gardener.md)).
The two age tasks, `workflow-artifacts` and `workflow-runs`, ship
`dry_run: true`. `leftover-workflow-runs` ships live: it deletes ended runs on
deleted branches of workflows that are not on `main`, at most
`max_deletes_per_run` a wake. To stop it, set its declaration's `dry_run` to
`true`, or its `lifecycle_status` to `paused`.

### 1. See what the window selects

Read the task's row in the gardener's record from the last wake, under
`state/raw/gardener/<YYYY>/<MM>/<DD>/`: `selected` is how many members the window
holds, `deleted` is how many a live pass would take, up to the ceiling, and
`stopped_because` says whether there is more. That wake's log lists every member
by id, in `data.taken` of the task's `gardener_task_finished` event. Each age
task reads only what was created after the newest `handled_through` on its recent
rows with the same `dry_run`, so its `selected` counts the members of those days,
and `handled_through` says how far its walk has got. `leftover-workflow-runs`
looks again at every wake.

To see it now, install the package
([Local runs](../architecture/publishing/idhazh-gardener.md#local-runs)), export
`GITHUB_REPOSITORY`, give `gh` a token and run the task from the checkout root.
It lists the collection, deletes nothing while the declaration says
`dry_run: true`, writes the record into the checkout and pushes nothing:

```
bun run services/gardener/src/run-gardener-task.ts workflow-artifacts --run-id <YYYY-MM-DD-N> --attempt 1 --git-sha <sha>
```

The age is `window.value` in `config/gardener/workflow-artifacts.json` and the
ceiling is `max_deletes_per_run` beside it.

### 2. Read how the pass ended before you read the list

Each task logs one `gardener_task_finished` event, one line of JSON, when it ends
([../architecture/publishing/idhazh-gardener.md](../architecture/publishing/idhazh-gardener.md#what-a-shard-logs)).
Its `data.outcome` is one word, and `data.next` says in one sentence what happens
next.

| # | `outcome` | What it means | What to do |
| --- | --- | --- | --- |
| 1 | `dry-run` | the pass was a dry run: `taken` is what a live pass would delete, and nothing was deleted | to delete them, follow step 3 |
| 2 | `done` | the window held members, and nothing else is inside it | one live pass finished the job |
| 3 | `ceiling` | there is more, and `resume_from` names the member the next pass starts at | nothing; each later wake takes the next batch |
| 4 | `failed`, with `fault` `raised` | a code defect, or any failure no other word names such as a missing setting or a refused call, stopped it; `error` names the exception's type and `where` the line of code it passed through. On a live pass the members in `taken` are gone | fix the cause; the next wake retries from `resume_from`, or from the oldest member the window holds when there is none |
| 5 | `deferred`, with `fault` `api-unavailable` | GitHub's API answered 429, 5xx or a rate-limit 403, or did not answer | nothing; the next wake retries, and the job stays green |
| 6 | `not-due` | no member is inside the window yet | nothing |

A `not-deletable` note in `recovered` names a member GitHub answered 409 or 422
for; it counted against the ceiling, and it stays on GitHub until a person
removes it. A dry run past its ceiling counts the rest of that day without
listing it, and the next dry run starts after `handled_through`.

### 3. Delete

Set the declaration's `dry_run` to `false`, in one reviewed commit taken after a
scheduled wake has logged its list, and name the decision - who made it, when and
why - in that commit's message.
The next wake takes up to the ceiling, and each wake after it takes the next
batch until a wake's `outcome` is `done`. Each wake is the
same shape and the same cost whatever the backlog is - that is what the ceiling
is for.

What a wake's exit code means is on the gardener's page: a task a code defect
stops part way is exit 1, a task GitHub's API did not answer is deferred and
leaves the exit code at 0, and either row says where the next pass starts.

## Prune a range of days out of a ledger

Install the Gardener package first
([local runs](../architecture/publishing/idhazh-gardener.md#local-runs)), then
run the command from the checkout root:

```
bun run services/gardener/src/prune-ledger-days.ts --target feed-health --since 2026-08-24 --until 2026-08-26
```

Both ends are named and both are inclusive, so `--since X --until X` is one day.
`--dry-run` is on by default here too, and `--no-dry-run` is the second word.
A live pass changes files in the checkout and pushes nothing, so commit what it
changed.

`--max-deletes` bounds a pass. Its default is every day the range names, so a
range you typed is taken whole unless you ask for a smaller bite:

```
bun run services/gardener/src/prune-ledger-days.ts --target content-similarity-judge-threshold-history \
  --since 2025-01-01 --until 2025-12-31 --no-dry-run --max-deletes 30 \
  --run-id 2026-10-08-1 --commit <full sha of the checkout>
```

The command exits 0 when it finishes, 1 when a delete or a write stopped it part
way, and 2 when the line or the config is refused, with the reason on stderr.
Which ledgers this may be pointed at, and which are refused and why, are in
[../architecture/publishing/retention.md](../architecture/publishing/retention.md#a-named-prune-one-ledger-one-range-of-days).

### A ledger the door files

A ledger whose `config/ledgers.json` entry says `raw-and-compact` keeps a day's
rows in its raw files until a compaction packs them into a daily file, then a
month file, then a year file. One file can hold many days, so a pass takes rows,
not files. For the days it takes, it deletes their raw files, rebuilds each daily, monthly or yearly file
that holds one of them without their rows, and rewrites the index beside it. A
file whose every row goes stays as an empty file, so no index has a hole.

```
bun run services/gardener/src/prune-ledger-days.ts --target item-health --since 2026-08-24 --until 2026-08-26
bun run services/gardener/src/prune-ledger-days.ts --target item-health --since 2026-08-24 --until 2026-08-26 \
  --no-dry-run --run-id 2026-10-01-1 --commit <full sha of the checkout>
```

- A live pass needs `--run-id` and `--commit`. Each file it rebuilds names that
  run and that commit as its writer, so a later reader can trace the file. A
  dry run needs neither; given both, it builds exactly the files the live pass
  writes, so its byte counts are the live pass's.
- Each line of the list says `remove` or `rewrite`. A month or a year file is
  rewritten, never removed, because it holds other days.
- A member is a day, and `--max-deletes` caps the days, oldest first. An index
  counts a file's rows and not a day's, so every day of the range in a month or
  a year file that holds a row counts, whether or not that day filed one.
- Whether the command may take a ledger's days is that ledger's compaction
  declaration's `prune_refusal`, in `config/gardener/compact-<folder>.json`,
  where `<folder>` is its door folder with `/` written `-`.
  `null` lets it; a sentence refuses the ledger and is the reason printed.
  `summary-quality-evals` carries one to protect retained quality evidence from
  manual deletion. Its configured yearly policy may expire old evidence
  36 calendar months after UTC year-end. A ledger the planner owns is refused
  too, because this command cannot rewrite its files.
- A pass the ceiling stopped is finished by running it again with `--since` set
  to the day the report names. A pass a failure stopped is finished by running
  the same command again. It takes only what is left.

## Failure modes

| What you see | What happened | What to do |
| --- | --- | --- |
| a collection task ends `failed`, with `where` in `src/read-gh-response.ts` | `gh` could not make the call: it has no token (`error` is `Error`), or GitHub refused it, for example a token without `actions:write` (`error` is `GithubApiError`) | export `GITHUB_TOKEN` with `actions:write` for this repository, or `gh auth login`. Never put a token in a file |
| a collection task ends `failed`, with `where` in `src/read-repository-slug.ts` | `GITHUB_REPOSITORY` is not exported, or is not `account/name` | export `GITHUB_REPOSITORY` as `account/name` |
| `a prune takes the name of a ledger, not ...` | a path, or a word no ledger has, was passed where a name belongs | pass one of the words the message lists. There is no argument on either route a path can travel through |
| `published is refused: ...` | you named a ledger that must not forget | read the reason in the message. It is a decision, not an oversight |
| `summary-quality-evals is refused: ...` | the ledger's compaction declaration refuses it | read the reason. Changing it is a reviewed edit to that declaration's `prune_refusal` |
| `--no-dry-run rewrites the files ...` | a live pass had no `--run-id` or no `--commit` | pass both: the run id as `YYYY-MM-DD-N` and the full forty-character sha |
| `... cannot be read` or `... names <period> and no file holds it` | an index or a data file of the ledger is damaged, or an index names a file that is gone. Nothing was changed | restore the file from git, then run the command again |
| `... cannot be rebuilt, so nothing was changed` | a file holding the days cannot be written back without them; the message says why | fix that file, for example by restoring it from git, then run the command again |
| `--since ... is after --until ...` | the two ends are swapped | the oldest day comes first |
| the list, then `the pass stopped at ...` and exit 1 | a delete or a write failed part way; the files listed have already changed | fix the cause, then run the same command again |
| a `gardener_page_out_of_order` event naming page N of `workflow-artifacts` | GitHub's pages no longer run from the oldest day to the newest. The pass read every page, held each artifact to the line, and kept its mark | nothing for one wake. If every wake says it, GitHub changed its order: each pass then reads every page, so tell the gardener's maintainer |
| a `gardener_page_count_changed` event naming page N of `workflow-artifacts` | an artifact was made or removed while the pass read, so one may have been missed. The pass kept its mark | nothing; the next wake starts from the same mark and reads again |
| a `gardener_list_end_missing` event naming page N of `workflow-artifacts` | GitHub's count no longer names the last page, so the pass may have started in the middle of the list. It kept its mark | nothing for one wake. If every wake says it, the count stops short of the list: tell the gardener's maintainer |
| the same members are listed on every run | the pass is a dry run | for a ledger, add `--no-dry-run`; for a GitHub collection, set its declaration's `dry_run` to `false` |

## See also

- [../concepts/atomic-deletes.md](../concepts/atomic-deletes.md) - what atomic means here, and why a range is not one.
- [../architecture/publishing/retention.md](../architecture/publishing/retention.md) - what bounds each tree, and which ledger carries which window.
- [../concepts/config/idhazh-gardener.md](../concepts/config/idhazh-gardener.md) - the two collection declarations and the ages they keep.
- [run-the-gates.md](run-the-gates.md) - the checks to run after a change to either route.
