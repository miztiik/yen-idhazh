# How the digest scores faithfulness locally

**Last Updated**: 2026-12-16

How a digest worker uses the same faithfulness checkpoint without loading the
Python Transformers stack. The [evaluation concept](../../concepts/evaluation.md)
owns the window and confidence rules. The separate [summary evaluator](summary-evaluator.md)
owns its interactive scoring workflows.

The job reads its model sources and resource bounds from
`config/summary-evals/faithfulness-scorer.json`. Preparation resolves the current
publisher weights, independent ONNX conversion and official tokenizer. The
conversion must contain every original floating-point weight, allowing a matrix
transpose where the graph uses the other orientation. It cannot load a separate
weight file, custom operator or remote model code. A verified receipt records
the exact files that passed; the scoring process rechecks their hashes before
loading them. Each digest job also runs the recorded score cases before it
starts serving that conversion.

The local TypeScript API owns one CPU model session. The digest sends one
source window and summary per request on loopback, with a private lease. Each
sequence is unpadded and untruncated. The API returns the checkpoint's
probability of support from the first token's classification scores. Request
text never enters logs or leaves the job. Closing the owning task ends the
listener and releases the model session.

The Python caller keeps the existing overlapping windows, full-source
comparison and confidence cuts. When scoring cannot start or fails for an
item, the digest can still publish the item as not scored. No older scorer is
loaded as a fallback.

## Design rationale

Running the existing graph directly removes PyTorch and Transformers from the
digest scorer without changing its model or thresholds. The extra ONNX and
safetensors readers serve asset verification only. The native tokenizer and
ONNX runtime stay on the runner and add no published-site bytes. The bundled
CPU runtime does not need installer scripts for accelerator downloads. The live-model
gate compares confidence decisions as well as scores: the permitted absolute
score error is `0.000001` against the recorded CPU predictor, and no recorded
confidence band may change.

## See also

- [Evaluation](../../concepts/evaluation.md)
- [Run the gates](../../how-to/run-the-gates.md)
- [Local pipeline API ownership](../../reference/serve-pipeline-apis.md)
