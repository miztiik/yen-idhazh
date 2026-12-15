# How one job obtains verified text vectors

**Last Updated**: 2026-12-15

The job-local text encoder turns ordered text into bounded vectors. It does
not own article identity, clustering, publication, or saved vectors.
It is separate from the [browser search encoder](publishing/the-on-device-encoder-and-its-vectors.md).

## Install and prepare

The native service uses the shared Bun/Hono host and strict Zod contracts.
Its lockfile pins Transformers.js and the native ONNX Runtime addon for
CPU execution. The service adds no runtime or bytes to the published site.
The verified files are about 1.12 GB, including the text graph, weights
and tokenizer; no image or audio weights are downloaded.
See the [native gates](../how-to/run-the-gates.md#native-text-encoder) for the
installation and checks.

`config/text-encoder/settings.json` selects the default preset. The
[text-only FP32 preset](../../config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json)
pins the export revision, runtime versions, dimensions, context, thread count,
prefix and SHA-256 of every file the loader needs. Preparation downloads
only the FP32 graph, its separate weight file, and the named config and
tokenizer files. It stages verified bytes atomically; the listener checks the
manifest again and loads from disk only. The loader follows the
[Transformers.js text-only example](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX#2-selective-encoder-loading)
with [native CPU execution](https://huggingface.co/docs/transformers.js/en/tutorials/node).
It never loads media encoders, another precision, or hosted inference.

From the repository root:

```bash
bun run services/text-encoder/scripts/prepare-assets.ts
bun run services/text-encoder/src/run-text-encoder-task.ts --help
```

Table A - Operator flags

| Id | Flag | Default and effect |
| --- | --- | --- |
| A1 | `--root` | Current checkout directory. Relative paths resolve from this root. |
| A2 | `--settings` | `config/text-encoder/settings.json`. Alternate settings must stay under that config directory. |
| A3 | `--preset` | The settings' `default_preset_file`. A cluster invocation must select its recipe's preset. |
| A4 | `--assets` | `backend/var/text-encoder/<preset_sha256>`. An explicit run-local directory must stay under `backend/var/`. Prepare it before serving. |
| A5 | `--recording-context` | Task-only; absent means no ledger writes. A trusted launch names one UTC accounting day and a private state root. |
| A6 | `--help`, `-- COMMAND ...` | Help does no work. The task requires one trusted command after `--`; use `bun run ... -- -- COMMAND` to pass that delimiter to the script. The command receives `--encoder-binding` and the path to a private startup file. |

Unknown, duplicate and missing-value flags fail. Text and work bounds and
diagnostic level live in encoder settings; address and supervision live in
the [shared listener map](../reference/serve-pipeline-apis.md#listener-authority).
Neither the model nor the destination can be selected by a request.

## Request and process behavior

The [route reference](../reference/api-routing.md#current-text-encoder-family)
owns the dated paths. The API requires a private lease, rejects browser
origins and foreign hosts, and returns uncached responses. It accepts one
bounded request at a time. It counts the exact prefix and special tokens on
the full unpadded input, refuses text that does not fit, and never truncates.
Reserved media tokens are treated as text-only inputs, not attachments.
An admitted input gets one forward and a normalized, finite vector. The
reply retains order and includes the actual export/preset identity and
reconciled work counts.

The listener also mounts `/api/2026-12-11/verify-story-pairs`
(`declare-verifier-contracts.ts`, `load-verifier-model.ts`,
`verify-story-pairs.ts`) for bounded Stage-2 sequence-pair event verification.
`config/text-encoder/settings.json` selects the pinned FP32 cross-encoder preset
(`config/text-encoder/presets/ms-marco-minilm-l6-v2-onnx-fp32.json`, about 91.7
MB total across graph, weights and tokenizer, `logit_1way` head, `max_tokens:
512`, `max_verify_work_tokens: 98304`). When `verifier_preset_file` is `null`,
or when an isolated draw-only root stages only the primary encoder without the
verifier preset or directory, the route returns HTTP 200 with `status:
"unavailable"` and zero forwards without marking the encoder failed; tampered or
partial verifier bytes still fail startup. When the verified local ONNX
sequence-classification preset is active, `verifyStoryPairs` tokenizes both
`(left, right)` and `(right, left)` without truncation (`context_exceeded` when
either exceeds `max_tokens`, `budget_exhausted` past pair or time caps), maps
bidirectional probabilities to `same_event`, `different_event` or
`insufficient_evidence` with exact-substring evidence quotes, and emits
`text-encoder.verify` CloudEvents containing counts and timings only. No
previous routes or alternate model are served.

The cluster recipe preserves the full 8,192-token cap including the prefix
and special tokens. The cluster caller batches complete texts within the
default encoder's committed work and serialized byte limits; it never
breaks one input into pieces.

The supervisor verifies the private readiness nonce and PID and the native
health identity before launching the caller. Only a verified loopback
binding crosses to the caller. A disconnected caller does not release a busy
model. Closing the parent pipe stops admissions, drains native work and
disposes the model. Forced cleanup is a failure and targets only the owned
child. The private binding is removed after use.

## Logs and Task Performance

Native CloudEvents carry trace context, typed refusals, measured work and
lifecycle outcomes to shared stderr and owned server evidence. They never
carry articles, vector values, leases or raw native diagnostics. `DEBUG`
adds asset verification diagnostics; required receipts remain at every level.

A trusted task uses the [machine recorder](../reference/task-performance-api.md)
to file one `encode-texts` terminal result for its UTC accounting day. It
reconciles tokens from successful forwards and counts actual attempted
forwards and inference time. If enabled, Host Probes samples the verified
child, not the caller. Unknown resources remain null. Failed recording is
reported and never creates a success receipt. The receipt does not publish
state or authorize a release.

## Design rationale

Paired CPU benchmarks on 2026-12-15 (Windows x64, Bun 1.3.13, `onnxruntime-node`
1.30.0, 4 intra-op threads) across 18 real multi-outlet and false-merge pairs
from the 2026-12-13 through 2026-12-15 digests selected
`cross-encoder/ms-marco-MiniLM-L6-v2` (`91.0 MB` FP32 weights, `139.5 ms/pair`
over 30 forwards) over `cross-encoder/nli-deberta-v3-xsmall` (`284.2 MB` FP32,
`401.8 ms/pair`) and `cross-encoder/quora-distilroberta-base` (`328.6 MB` FP32,
`401.1 ms/pair`). Standard MNLI entails only when every detail in the hypothesis
follows from the premise, so multi-outlet breaking reports with updated casualty
counts or distinct outlet sentences scored `< 0.04` entailment (`0.99`
contradiction on `13` vs `11` casualties; `5/5` false splits under
non-entailment cutoffs), and `quora-distilroberta-base` scored `< 0.01` on
3 of 8 true breaking events. `ms-marco-MiniLM-L6-v2` scored `0.971` to `0.9998`
bidirectional mean probability on 16 of 18 true pairs (`>= 0.620` on all 18,
`0/18` false splits at `binary_different_max: 0.42`) while rejecting cross-event
summit and hub leaks (`0.049` to `0.326 <= 0.42`), cutting weight download by
`68.0%` (`91.0 MB` vs `284.2 MB`) and pair latency by `65.3%` (`139.5 ms` vs
`401.8 ms`) so 160 pairs fit inside the 25-second Stage-2 cap.

## See also

- [cluster-stories.md](cluster-stories.md) - how Digest and Council use the vectors.
- [../reference/api-routing.md](../reference/api-routing.md#current-text-encoder-family) - dated encoder operations.
