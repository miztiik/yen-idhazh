# Model throughput and why it drifts inside a run

**Last Updated**: 2026-12-25

What the two model rates mean, why the slow half of a run is slow, which CPU
runtime choices govern throughput, and what a change in either rate is allowed
to prove.

This page is intentionally model-independent. Live rates belong to the
committed telemetry ledgers (`item-health`, `host-fingerprint` and
`task-performance`) and change whenever weights, quantisation, prompts, runtime
build or runner hardware change. The column contracts and derivations live in
[`../sources/item-health.md`](../sources/item-health.md); current cost sizing
rules live in [`../../reference/pipeline-cost.md`](../../reference/pipeline-cost.md).

## Two rates, not one

The runtime charges every completion in two phases that execute on different
hardware bottlenecks:

| Phase | What it is | Bottleneck on CPU runners | Rate formula |
| --- | --- | --- | --- |
| **read** (prefill) | Evaluating uncached prompt tokens in batches (`--ubatch-size`). | Compute-bound tiled GEMM across all logical threads (`--threads-batch`). | `(input_tokens - cached_tokens) / (prefill_ms / 1000)` |
| **write** (decode) | Generating output tokens autoregressively, one step at a time. | Memory-bandwidth and barrier-bound GEMV plus attention over the populated KV cache (`--threads`). | `output_tokens / (decode_ms / 1000)` |

**Read counts only evaluated tokens, never cached tokens.** Dividing total
`input_tokens` by `prefill_ms` counts skipped prompt-cache tokens as compute
and inflates the reported rate whenever prefix reuse is high. Keep prompt
cache reuse (`cached_tokens / input_tokens`) as its own separate metric.

**Compute pooled rates as total tokens over total seconds, never the mean of
per-item rates.** A ratio averaged across items gives a short item the same
weight as a long feature article.

## Each call is charged on its own, and the item is their sum

`Summary`, the item-health ledger and published projections record the five
cost numbers (`input_tokens`, `output_tokens`, `cached_tokens`, `prefill_ms`,
`decode_ms`) per call slot as well as their item-level totals. In the two-turn
digest path, Turn 1 (summary and editorial classification) writes to `summary_*`
(`call_2`) and optional Turn 2 (visual planning when source readings exist)
writes to `label_*` (`call_1`).

**The five flat item cells equal the sum over recorded calls.** The contract
enforces this identity so pooled readers (`day_metrics`, console aggregations
and `reconcile_prefill.py`) stay consistent regardless of whether an item made
one call or two.

**Per-call stopwatches isolate server wait.** `label_ms` and `summary_ms` are
client wall-clock timers around each HTTP request; subtracting `prefill_ms +
decode_ms` isolates transport, JSON serialization and server queuing wait. The
per-call token rates always divide by server-reported `prefill_ms` and
`decode_ms` so queuing delay is never misattributed to model speed.

## The read rate is checked against the server, and it holds

Every item-level timing comes from the completion response body. `llama-server`
also exposes cumulative counters on `/metrics` (`llamacpp:prompt_tokens_total`,
`llamacpp:prompt_seconds_total`, `llamacpp:tokens_predicted_total`,
`llamacpp:tokens_predicted_seconds_total`, `llamacpp:n_tokens_max`).

Each `work` shard records its final serving counters as a `model-serving` row
in `task-performance`. `backend/utilities/reconcile_prefill.py` reconciles
pooled ledger totals against those server counters using the
[Hardware attribution rule](../publishing/console-machine.md#what-may-not-be-pooled),
keeping the client-side ledger verifiable by an independent instrument.

### A reply the stage refused used to be missing from one side of this check

Refused replies (schema mismatch, output truncation, leaked address, unexpected
reasoning) still consumed prompt prefill and token decode on the server. The
summarize stage passes those completions into the failure payload so failed
items carry their real token and millisecond costs and reconcile cleanly with
server counters. Only calls that never received a reply leave cost cells empty.

## Nothing carries over between articles

Each article is an independent request cycle against a single slot
(`--parallel 1`). The only state carried across articles is the **shared
prefix cache** (the byte-identical system prompt and checkpoints). Reusing that
prefix skips re-evaluating shared prompt tokens on subsequent items; an article
is never slowed by previous articles' text.

## The window is checked before the call is sent

Digest Work counts the rendered summary request with the served tokenizer
and checks the live slot size. It caps the answer to the remaining room.
When the request is over `summarize.max_prompt_tokens` or would fill the slot,
it sends a shorter prefix of the article, cut at a paragraph break, or at a
word when no paragraph fits. If not even one word fits, it records
`context_exceeded` without sending that completion.

The visual request has a separate check. It includes the original article,
the visual instructions and readings, and room for its answer, not the
summary reply. When the first request reports usage, the worker also checks
its input tokens plus the visual addendum and answer allowance. If it does not
fit, the worker records `not_reachable` without sending Turn 2 or losing the
summary.
When reporting prompt budgets, the worker tokenizes the instruction scaffold
through the serving API and reports the remaining room against the live slot
context.

## The write rate still falls through a run, and the cause is the ordering

Native Work processes each shard's items shortest source first so a
clock-limited shard leaves its longest items unworked rather than its quickest.
Because later items in a shard carry longer prompts and longer replies, average
decode throughput trends downward over the second half of a shard:

- **Longer context:** every generated token attends across all populated KV
  positions in the full-attention layers.
- **Longer replies:** context grows with every generated token, lowering the
  mean rate over long generations relative to short ones at the same prompt.

Both are per-request context effects, not server degradation across requests.

## Concurrency inside a shard is not a lever, but shard count is

On 2-physical-core / 4-logical-vCPU hosted runners, `--ubatch-size 512` already
saturates all logical threads during prefill and single-sequence decode is
already memory-bandwidth bound. Serving multiple concurrent slots inside one
runner divides memory bandwidth and cache capacity without meaningful aggregate
gain.

Horizontal sharding (`partition.max_shards` in `config/feed-ingest-plan.json`) is
the real wall-clock lever: each shard runs on its own runner with dedicated CPU
cores and memory.

## CPU runtime levers that govern decode throughput

Hosted `ubuntu-latest` runners provide two physical CPU cores (four logical SMT
processors), about 15.6 GiB of RAM and no GPU across multiple AMD EPYC and
Intel Xeon families. Four runtime properties move CPU decode throughput across
models and must be held in `config/models/<name>.json`:

1. **No speculative `draft-mtp` on 2-core CPU runners.** Small-batch
   verification (`M = 4`) misses x86 tiled GEMM thresholds (`M >= 8`), repeats
   recurrent-state snapshots on hybrid architectures, and runs the full
   vocabulary output projection per draft token. Even at moderate acceptance
   rates, verification plus draft overhead exceeds single-token decode cost and
   raises resident memory.
2. **Keep KV cache at `f16` with `--flash-attn on`.** The
   [preset runtime settings](../../concepts/config/model-file.md#runtime-settings)
   explain the CPU cost of quantized KV.
3. **Avoid double weight buffering when repacking.** Never pair
   `--load-mode mmap+mlock` with weight repacking: `mmap` locks the GGUF file
   mapping beside the repacked buffer, doubling weight RAM and exhausting 16 GiB
   runners. Use `--load-mode none` (or `mlock`, which sets `use_mmap=false`)
   with repacking enabled for x86-repackable quantisations (`Q4_K_M`, `Q4_0`,
   `IQ4_NL`), and keep `--no-repack` for `Q5_K`/`Q6_K` formats whose x86
   repacking is absent or slower at batch-1 decode on AMX hosts.
4. **Use `--threads 2 --threads-batch 4` without CPU affinity pinning.**
   Single-token decode is memory-bandwidth and barrier bound and runs faster on
   one thread per physical core than oversubscribed across SMT siblings, while
   batched prefill stays compute bound and uses all four logical threads. Omit
   `--cpu-range` and `--cpu-strict` so the OS scheduler spreads the two decode
   threads across both physical cores rather than pinning SMT siblings on
   core 0.

## The processor a shard draws moves throughput harder than most knobs

Hosted runners assign different AMD EPYC and Intel Xeon processor families from
job to job, and prefill and decode speeds diverge sharply across them even with
identical weights and configuration:

- **Never attribute a throughput shift to a config change until `cpu_model` is
  matched.** Join `item-health` to `host-fingerprint` on `(date, run_id, shard)`
  and compare within each CPU family.
- **Prefill and decode do not rank CPUs identically.** AMX-capable Xeon hosts
  often lead on batched prefill while higher-bandwidth EPYC hosts lead on
  single-token decode, so fleet averages shift with runner pool composition.

## What this means when reading the console chart

- **A wide candle is normal.** Spread within a day reflects article lengths and
  mixed runner CPUs.
- **Compare pooled rates within the same CPU class.** Whole-day pooled figures
  (total tokens over total seconds) weight each item by actual work done.
- **Check prompt reuse and host mix before blaming a model change.** Both move
  headline prefill and decode candles without any change to weights or runtime.
- **Rate changes measure speed, not quality.** Evaluate faithfulness,
  classification and visual accuracy separately
  ([`../../concepts/evaluation.md`](../../concepts/evaluation.md)).

## Design rationale

- **Shortest-first item order stays:** a shard that reaches its clock ceiling
  leaves its longest items unfinished rather than its quickest, maximizing
  completed articles per shard without affecting item output.
- **Per-day spreads beat single-point lines:** drawing quantiles makes normal
  article-mix and host-mix variance visible instead of reading like a
  regression.
- **Server `/metrics` stays on:** independent server counters verify client-side
  per-item timings and expose peak context (`llamacpp:n_tokens_max`) and slot
  concurrency (`llamacpp:n_busy_slots_per_decode`).

## See also

- [`../sources/item-health.md`](../sources/item-health.md) - per-item timing columns and rate derivations.
- [`../../concepts/config/model-file.md`](../../concepts/config/model-file.md) - model-file server flags and memory rules.
- [`prompt.md`](prompt.md) - prompt structure, reply schemas and output limits.
- [`../../reference/pipeline-cost.md`](../../reference/pipeline-cost.md) - runner cost methodology and CPU invariants.
- [`../../concepts/pipeline-loop.md`](../../concepts/pipeline-loop.md) - stage execution and shard ordering.
