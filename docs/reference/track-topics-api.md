# Track topics API

**Last Updated**: 2026-12-24

The job-local API of the [topic service](../architecture/track-topics.md). It
listens on the `track-topics` listener in `config/hono-server.json` (loopback,
port 8804). Every request and response has a schema in
`services/track-topics/src/declare-topic-contracts.ts`, version `2026-12-24`.

## Methods

| Method | Path | Needs | Purpose |
| --- | --- | --- | --- |
| GET | `/api/2026-12-24/get-track-topics-health` | - | Which of embedding, generation and faithfulness are available |
| GET | `/api/2026-12-24/get-track-topics-schema` | - | OpenAPI document |
| POST | `/api/2026-12-24/build-topic-map` | encoder | Stories to topics, story groups, events and measures |
| POST | `/api/2026-12-24/label-topic` | llama | Keywords and topic sentences to a short name and one sentence, or why not |
| POST | `/api/2026-12-24/digest-event` | llama; scorer optional | 2 to 10 dated reports to one checked digest |
| POST | `/api/2026-12-24/assign-story-topics` | encoder | New stories to a saved map's topics, or `-1` |
| POST | `/api/2026-12-24/score-topic-map` | encoder | A named map with each name's faithfulness and every measure judged |

`assign-story-topics` and `score-topic-map` refuse another encoder's vectors
(`preset_sha256`), because a centroid only means something in its own space.

## Errors

A refusal body is `{"version", "code"}`.

| Code | Status | Meaning |
| --- | --- | --- |
| `INVALID_REQUEST` | 400 | The body does not match its schema |
| `BODY_TOO_LARGE` | 413 | Over `limits.max_body_bytes` |
| `CAPABILITY_UNAVAILABLE` | 503 | The model this method needs was not provided at startup |
| `OPERATION_FAILED` | 500 | The method failed; the failure event's `code` names the cause |

## Running it

Set up once:

1. Run `bun install --frozen-lockfile --cwd <package>` for each of
   `packages/common-contracts`, `packages/ledger-file-writer` and, under
   `services/`, `serve-pipeline-apis`, `llama-serving`, `faithfulness-scorer`,
   `cluster-stories`, `host-fingerprints`, `host-probes`, `task-performance`,
   `text-encoder` and `track-topics`.
2. `python -m pip install -r services/track-topics/worker/requirements.txt`,
   then `python -m pip install --no-deps "bertopic>=0.17.4"`.
3. `bun run services/text-encoder/scripts/prepare-assets.ts --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json`
4. For `describe` only: `bun run --cwd services/faithfulness-scorer prepare-assets`,
   and prepare the llama server as in [the model on a runner](ci-model-runtime.md).

`run-topic-job.ts` starts the listener, calls the methods and stops it. The
model bindings come from the existing job wrappers:

```text
bun run services/text-encoder/src/run-text-encoder-task.ts \
  --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json -- \
  bun run services/track-topics/src/run-topic-job.ts build

bun run services/llama-serving/src/run-serving-job.ts run --config-root config -- \
  bun run services/faithfulness-scorer/src/run-faithfulness-task.ts --allow-unscored -- \
  bun run services/track-topics/src/run-topic-job.ts describe

bun run services/text-encoder/src/run-text-encoder-task.ts \
  --preset config/text-encoder/presets/embeddinggemma-2-unprefixed-onnx-fp32.json -- \
  bun run services/track-topics/src/run-topic-job.ts score

bun run services/track-topics/src/run-topic-job.ts report
```

`build` takes `--to` (a UTC day) and `--days`. Outputs go to
`backend/var/track-topics/run` unless `--out` says otherwise:
`topic-map.json`, `topic-report.html`, `summary.md` and the saved BERTopic
model in `model/`.

## Logging

Each method writes CloudEvents to stderr: stage, completion or failure, with
counts and durations. No event carries story text.

## See also

- [Topics, events and consolidated digests](../architecture/track-topics.md)
- [Serve pipeline APIs](serve-pipeline-apis.md)
