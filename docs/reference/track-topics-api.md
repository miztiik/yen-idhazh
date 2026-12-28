# Track topics API

**Last Updated**: 2026-12-28

The job-local API of the [topic service](../architecture/track-topics.md). It
listens on the `track-topics` listener in `config/hono-server.json` (loopback,
port 8804). Every request and response has a schema in
`services/track-topics/src/declare-topic-contracts.ts`, those of the tree
stages in `declare-tree-stage-contracts.ts` and the hot ranking's in
`declare-hot-contracts.ts`, version `2026-12-27`.

## Methods

| Method | Path | Needs | Purpose |
| --- | --- | --- | --- |
| GET | `/api/2026-12-27/get-track-topics-health` | - | Which of embedding, generation and faithfulness are available, and which model and prompts write text |
| GET | `/api/2026-12-27/get-track-topics-schema` | - | OpenAPI document |
| POST | `/api/2026-12-27/build-topic-map` | encoder; stores | The window's stories, a mode and the saved map, after the link and placement stages: topics over the tree's events, story clusters, events and measures. It also chooses every event's [second topic](../architecture/topic-tree.md#a-second-topic) again |
| POST | `/api/2026-12-27/suggest-topic-names` | llama | A topic's story clusters, keywords, neighbours and the names taken to a [checked name](../architecture/track-topics.md#how-a-topic-is-named) and one sentence |
| POST | `/api/2026-12-27/digest-event` | llama; scorer optional | 2 to 10 dated reports to one checked digest |
| POST | `/api/2026-12-27/explain-event` | llama when two reports differ; scorer optional | 1 to 10 dated reports to the checked [why and how](../architecture/track-topics.md#what-happened-in-each-event), each null when the reports give none |
| POST | `/api/2026-12-27/write-briefing` | llama; scorer optional | 1 to 12 event headlines and summaries to one checked briefing |
| POST | `/api/2026-12-27/score-topic-map` | encoder | A named map with each name's faithfulness and every measure judged |
| POST | `/api/2026-12-27/link-story-sets` | encoder | Story sets to the events the linker forms inside each set, and the topic-stage similarity of named pairs |
| POST | `/api/2026-12-27/link-story-events` | encoder; stores | A loaded snapshot, the window's stories, their story clusters and the [story facts](../architecture/track-topics.md#how-a-topic-run-reads-them) the digest runs stated about some of them: each new story cluster joins an event, brings a dormant one back or starts one, and faded events leave the hot state. The answer names the stories whose facts it took (`facts_taken`) |
| POST | `/api/2026-12-27/revise-event-tree` | encoder; stores | The window and the workflow run: merges and splits of the window's events, applied once enough runs agree |
| POST | `/api/2026-12-27/assign-event-topics` | stores | Window events without a topic join the saved topic whose centre is closest, above its cut-off |
| POST | `/api/2026-12-27/revise-topic-tree` | encoder; stores | The saved map, the mode and the judge's odd-one-out answers: merges and splits of saved topics, unless a full fit is due |
| POST | `/api/2026-12-27/place-new-stories` | encoder; stores | A `link-story-events` request, linked and then placed in one call, with the new story clusters no saved topic covers. The events it changes get their [second topic](../architecture/topic-tree.md#a-second-topic) again |
| POST | `/api/2026-12-27/rank-hot-topics` | stores | The grown tree and the window's stories to the [hot topics and events](../architecture/track-topics.md#hot-topics), their pilled stories and the newest day's pilled share |

`score-topic-map` refuses another encoder's vectors (`preset_sha256`), because a
centre only means something in its own space. `build-topic-map` fits again
instead.

`link-story-sets` serves the [topic metrics](../architecture/track-topics.md#the-topic-metrics),
both the labelled replay and each event's weakest link; it reads no saved map and
writes nothing.

The tree stages (`link-story-events`, `revise-event-tree`,
`assign-event-topics`, `revise-topic-tree`, `place-new-stories` and
`build-topic-map`) write into the job's open [vector](store-vectors-api.md) and
[graph](store-graph-api.md) stores and publish nothing; only
[persist-state](persist-state-api.md) publishes a snapshot, after the stores are
checkpointed. `link-story-events` and `place-new-stories` open the stores on the
loaded directory and download the cold months they need through persist-state,
and the others use the stores as they left them. Their answer lists what they
weighed for each new story cluster and the story cluster links they made, which
the score stage asks the judge about, and counts the events they brought back and
retired; `revise-event-tree` answers with the merges and splits it applied, which
the judge is asked about too.

`place-new-stories` refuses a snapshot made with another encoder recipe (event
code `RECIPE_CHANGED`): only a map run embeds the whole tree again. It merges and
splits nothing, which only the daily map run does.

## Errors

A refusal body is `{"version", "code"}`.

| Code | Status | Meaning |
| --- | --- | --- |
| `INVALID_REQUEST` | 400 | The body does not match its schema |
| `BODY_TOO_LARGE` | 413 | Over `limits.max_body_bytes` |
| `CAPABILITY_UNAVAILABLE` | 503 | The model this method needs was not provided at startup |
| `OPERATION_FAILED` | 500 | The method failed; the failure event's `code` names the cause |

## Running it

The [`Track topics` workflow](../../.github/workflows/track-topics.yml) runs the
whole pipeline every day, and
[`Place new stories`](../../.github/workflows/place-stories.yml) runs `place`
after each digest run. To run either by hand, set up once:

1. Run `bun install --frozen-lockfile --cwd <package>` for each of
   `packages/common-contracts`, `packages/ledger-file-writer`,
   `packages/data-delivery`, `packages/assign-heir-ids` and, under `services/`,
   `persist-state`, `store-vectors`, `store-graph`, `serve-pipeline-apis`,
   `llama-serving`, `faithfulness-scorer`, `cluster-stories`,
   `host-fingerprints`, `host-probes`, `task-performance`, `text-encoder`,
   `model-guardrails`, `content-similarity-judge` and `track-topics`.
2. `bun run services/text-encoder/scripts/prepare-assets.ts --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json`
3. For `describe` only: `bun run --cwd services/faithfulness-scorer prepare-assets`,
   and prepare the llama server as in [the model on a runner](ci-model-runtime.md).

`run-topic-job.ts` starts the listener, calls the methods and stops it. The
model bindings come from the existing job wrappers:

```text
bun run services/text-encoder/src/run-text-encoder-task.ts \
  --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json -- \
  bun run services/track-topics/src/run-topic-job.ts build --previous <saved topic-map.json>

bun run services/llama-serving/src/run-serving-job.ts run --config-root config -- \
  bun run services/faithfulness-scorer/src/run-faithfulness-task.ts --allow-unscored -- \
  bun run services/track-topics/src/run-topic-job.ts describe

bun run services/text-encoder/src/run-text-encoder-task.ts \
  --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json -- \
  bun run services/track-topics/src/run-topic-job.ts score --previous <saved topic-map.json>

bun run services/track-topics/src/run-topic-job.ts report

bun run services/text-encoder/src/run-text-encoder-task.ts \
  --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json -- \
  bun run services/track-topics/src/run-topic-job.ts place
```

`build` takes `--to` (a UTC day), `--days`, `--previous`, `--mode`
(`auto`, `fit` or `update`), `--allow-empty-start` and, once for each file a
placement run uploaded, `--carried-decisions`. It starts the
[state](persist-state-api.md), [vector](store-vectors-api.md) and
[graph](store-graph-api.md) listeners itself, loads the newest snapshot and
publishes the next, so it needs `GITHUB_REPOSITORY` and a `GITHUB_TOKEN` with
`contents: write`. `--allow-empty-start` starts a new tree when the release holds
no snapshot. `place` takes `--to`, `--days` and `--allow-empty-start`, needs the
same access, and writes `tree-decisions.json`, `telemetry/topic-metrics.json`
and the [hot list](../architecture/track-topics.md#hot-topics) under `hot/`.
`score` takes the same `--previous` map to measure which IDs it kept. Outputs go
to `backend/var/track-topics/run` unless `--out` says otherwise:
`topic-map.json`, `tree-decisions.json`, `tree-revisions.json` (the merges and
splits `score` counts and asks the judge about), `topic-report.html`,
`summary.md` and `telemetry/topic-metrics.json`.

The workflow wraps each command in
`measure-topic-stage.ts --stage <name> -- <command>`, which files the runner's
fingerprint and the stage's performance under `telemetry/`;
`record-topic-telemetry.ts` lands those rows and the metric rows on `main`, and
`land-hot-stories.ts` the hot list.

## Logging

Each method writes CloudEvents to stderr: stage, completion or failure, with
counts and durations. No event carries story text.

## See also

- [Topics, events and consolidated digests](../architecture/track-topics.md)
- [The topic tree](../architecture/topic-tree.md)
- [Serve pipeline APIs](serve-pipeline-apis.md)
