# How the digest scores faithfulness locally

**Last Updated**: 2026-12-25

How a digest worker and standalone evaluation callers use the same faithfulness
checkpoint without loading the Python Transformers stack. The
[evaluation concept](../../concepts/evaluation.md) owns the window and
confidence rules.

The job reads its model sources, window bounds and admission limits from
`config/summary-evals/faithfulness-scorer.json`. TypeScript asset preparation
(`services/faithfulness-scorer/scripts/prepare-assets.ts`) resolves the current
publisher weights, independent ONNX conversion and official tokenizer against
published repository metadata and file digests. The conversion must contain
every original floating-point weight, allowing a 2D matrix transpose where the
graph uses the other orientation. It cannot load an external weight file,
subgraph, sparse initializer, training step, local function, custom operator or
remote model code. A verified receipt (`backend/var/faithfulness-scorer/verified-assets.json`)
records the exact files and observed revisions that passed; the scoring process
rechecks their hashes and repository bindings before loading them. Each digest
job also runs the recorded score cases before it starts serving that conversion.

The local TypeScript API (`services/faithfulness-scorer`) owns one CPU model
session on its configured loopback listener (`127.0.0.1:8797`), guarded by a
private lease. For the digest worker (`2026-12-16`), it scores one unpadded,
untruncated source window and summary per request and returns the checkpoint's
probability of support from the first token's classification scores. For
standalone document evaluation (`2026-12-17`), the same service plans anchored
whitespace word windows, reduces completed window scores by their maximum,
short-circuits identical full-source text without rescoring, and exposes its
observed health and derived JSON Schemas. Request text never enters logs or
leaves the job. Closing the owning task ends the listener and releases the
model session.

The successful single-window response carries the scorer's receiver child
trace context in W3C headers. Callers can match the response trace ID to the
request and distinguish the receiver span from the request span without
reading service logs.

The Python digest caller keeps its existing confidence cuts and calls the
window route unchanged. When scoring cannot start or fails for an item, the
digest can still publish the item as not scored. No older scorer is loaded as a
fallback.

## Memory grows faster than the word count

The digest cuts windows by words (`evaluation.chunk_words`), not by tokens, and
the scorer reads each window whole. Attention memory grows roughly with the
square of the token count, so a word limit does not bound memory: dense text puts
far more tokens into the same words.

One reading, on a 4 vCPU, 16 GB runner (Intel Xeon Platinum 8573C) with 900-word
windows: a 1,755-word article with 3.3 input tokens per word (other articles over
1,000 words in the same run: 1.5 to 1.9, all counted by the summary model's
tokenizer) took 59 s to score against their 3 to 6 s, and the runner's available
memory fell to 0.21 GiB while every other work shard kept at least 2.7 GiB. The
scorer's own memory is not recorded, so this cause is likely, not proven. Check
memory, not only time, before widening the window.

## Design rationale

Running the existing graph directly removes PyTorch, Transformers, `onnx`,
`safetensors` and `huggingface-hub` from Python without changing the model or
thresholds. Verification uses a fail-closed ONNX `ModelProto` wire scanner,
bounded `safetensors` header/FP32 reader and `onnxruntime-node` session check
rather than `onnx-proto` (which predates `ModelProto.functions`, `training_info`
and sparse-tensor attributes and drops unknown protobuf tags silently) or an
npm `safetensors` package (no official reader exists). The native tokenizer and
ONNX runtime stay on the runner and add no published-site bytes. The bundled
CPU runtime does not need installer scripts for accelerator downloads. The live-model
gate compares confidence decisions as well as scores: the permitted absolute
score error is `0.000001` against the recorded CPU predictor, and no recorded
confidence band may change.

## See also

- [Evaluation](../../concepts/evaluation.md)
- [Run the gates](../../how-to/run-the-gates.md)
- [Local pipeline API ownership](../../reference/serve-pipeline-apis.md)
