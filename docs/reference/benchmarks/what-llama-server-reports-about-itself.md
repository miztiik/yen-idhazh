# What llama-server reports about its own runtime settings

**Last Updated**: 2026-10-10
What the native server reported about its settings in the recorded run, and
where: its log, `/props` or `/metrics`. This is a historical measurement, not
a command for the [current serving task](../ci-model-runtime.md).

**Flash attention is observable, and only in the log, and only at verbosity 4 or
higher.** `/props` and `/metrics` say nothing about it: both come back
byte-identical whether the server was started with `-fa on` or `-fa off`. The
log at `-lv 4` says it three ways - a named state, a compute buffer that is
5.1 times larger without it, and a graph 180 nodes longer - and the log at the
default verbosity of 3 says none of them, because it prints twelve lines and the
whole model-loader block is missing.

So a check that flash attention is ACTIVE, rather than that a flag was accepted,
is writable today. It costs one flag on the server and about 15 KB of log per
server start. The same flag exposes the KV-buffer and compute-buffer lines.
This instrument reports what the server enabled; it does not prove that a
different model or context size fits in memory. The current per-model settings
and their weights binding are documented in
[the model boundary](../../architecture/summarize/model-boundary.md).

**The recorded runner build confirmed the log format.** Run
`2026-09-09-34379502244` at `log_verbosity: 4` wrote 1,306 log lines a shard
against 342 to 404 at verbosity 3, and the KV-buffer line was among them. One
correction from that run: on build 10598 the named state is
`llama_context: flash_attn = enabled`, not a `resolve_fused_ops` line.

**Method.** The binary reports 32,592 MiB of host memory. Taken
2026-09-09 between 01:42 and 01:50 local. Eleven server starts: one at the
default verbosity, one at `-lv 9`, and three each at `-lv 4` with no flag, with
`-fa on` and with `-fa off`. The then-current Python launcher built the
arguments from that run's committed preset; this was not a hand-written
launch. Absolute paths below were rewritten to their repository-relative form.

**Two things this is not, and both matter before any number here is quoted.**
This run used llama.cpp `b10444`, commit `5f754ea0e`, and the Digest at the
time used `b10598`, 154 builds later. The measured weights were
`Qwen3-8B-Q4_K_M.gguf` (5,027,783,488 bytes), not the Digest's 9B weights.
The memory numbers apply only to the 8B. The next section compares the lines
that both builds printed.

### A default start prints twelve lines, and the one row 3 wants is not among them

Verbatim, from `-lv` unset:

```text
0.00.167.722 I cmn common_param: common_params_print_info: verbosity = 3 (adjust with the `-lv N` CLI arg)
0.00.179.336 W srv llama_server: -----------------
0.00.179.357 W srv llama_server: CORS is set to allow all origins ('*') and no API key is set
0.00.179.358 W srv llama_server: this can be a security risk (cross-origin attacks)
0.00.179.359 W srv llama_server: more info: https://github.com/ggml-org/llama.cpp/pull/25655
0.00.179.360 W srv llama_server: -----------------
0.00.192.023 I srv load_model: loading model 'backend/models/Qwen3-8B-Q4_K_M.gguf'
0.01.350.960 W load: control-looking token: 128247 '</s>' was not control-type; this is probably a bug in the model. its type will be overridden
0.25.539.158 I cmn init: llama threadpool init, n_threads = 4
0.33.179.385 I srv load_model: initializing, n_slots = 1, n_ctx_slot = 8192, kv_unified = 'false'
0.33.279.911 I srv llama_server: model loaded
0.33.280.340 I srv llama_server: listening on http://127.0.0.1:38911
```

Absent at verbosity 3: `llama_model_loader:`, `print_info:`, `load_tensors:`,
`system_info`, `llama_kv_cache:`, `sched_reserve:`, and any line naming flash
attention. Present at verbosity 3: the window one sequence gets,
`n_ctx_slot = 8192`.

**The four committed CI captures under `tests/fixtures/runtime/` say the same
thing on the other recorded build**, which is what makes a laptop reading worth having
here. `2026-08-29-3-shard-0.server-head.txt` is `b10598` on a GitHub-hosted
runner against the 9B, and it opens with the same `verbosity = 3` line, the same
CORS block, the same `load_model: loading model`, the same
`init: llama threadpool init, n_threads = 4`, the same
`load_model: initializing, n_slots = 1, n_ctx_slot = 8192, kv_unified = 'false'`,
`model loaded` and `listening on` - eleven lines in common, in the same order,
before the first request. It differs by two lines and neither is a loader line:
`b10598` adds a notice that the default port will change, and this build adds a
warning about one token in the 8B's vocabulary. **So the startup grammar is the
same across the 154 builds and across the two machines**, and the missing block
was never a CI artefact or a build difference. It was the verbosity, on both,
all along. The recorded launcher captured stderr; stdout alone did not contain
these lines.

### Raising the verbosity brings all of it back

| `-lv` | stderr lines | stderr bytes | what appears |
| --- | --- | --- | --- |
| 3, the default | 12 | 1,085 | nothing new |
| 4 | 206 to 208 | 16,011 | the loader block, `system_info`, the KV and compute buffers, the flash-attention state |
| 9 | 3,036 | 210,079 | `graph_reserve` per node, and a second copy of the fit pass |

Line counts across nine `-lv 4` runs spanned 206 to 208; the two-line variation
is the memory-fit pass, which reports differently on a cold and a warm page
cache. Byte figures are from one representative run of each level.

### `-fa on` versus `-fa off`: three observables, all of them in the log

Three runs of each case. **Every figure below was identical in all three, so the
spread is zero.**

| Reading, at `-lv 4` | no `-fa` flag, as committed | `-fa on` | `-fa off` |
| --- | --- | --- | --- |
| `llama_context: flash_attn` | `auto` | `enabled` | `disabled` |
| `resolve_fused_ops: Flash Attention enabled` | present | absent | absent |
| `sched_reserve: CPU compute buffer size` | 112.01 MiB | 112.01 MiB | 572.01 MiB |
| `sched_reserve: graph nodes` | 1266 | 1266 | 1446 |
| `llama_kv_cache: CPU KV buffer size` | 1152.00 MiB | 1152.00 MiB | 1152.00 MiB |
| `/props`, whole document | identical | identical | identical |
| `/metrics`, whole document | identical | identical | identical |

**Read the first two rows together or the answer is wrong.**
`llama_context: flash_attn` prints what was ASKED for, not what happened - with
no flag it says `auto`, which is the state row 3 exists to refuse to accept as
an answer. `resolve_fused_ops: Flash Attention enabled` is the decision, and it
appears only when there was a decision to make, so it is absent from both
explicit settings. The two together cover all three cases and nothing else does.

**The recorded preset resolved flash attention to ON.** It omitted `-fa`,
so the binary defaulted to `auto`, which resolved to enabled on all four runs here.
The compute buffer says so independently: 112.01 MiB, the same as `-fa on`, and
460 MiB below `-fa off`. Whether it also resolves that way on a runner's
processor is untested and is not a question a laptop can answer.

### The check this made writable, and why it is gone

Against `llama-server.log`, after the server is healthy and with `-lv 4` passed:

```text
active = the log holds "llama_context: flash_attn = enabled"
 OR it holds both "flash_attn = auto"
 and "resolve_fused_ops: Flash Attention enabled"
refused = the log holds "llama_context: flash_attn = disabled"
absent = neither - which means the verbosity was not raised, and is a
 failure of the check rather than a report about attention
```

Three states, not two, and why the third one has to exist is in
[agent-notes/git-and-github.md](../agent-notes/git-and-github.md#reading-a-run).
Corroborate with `sched_reserve: CPU compute buffer
size`, which is a physical consequence rather than a restatement: on this model
at `n_ctx` 8192 it is 112.01 MiB with attention fused and 572.01 MiB without.
Corroboration is worth the line because the log grammar is llama.cpp's and moves
between builds, while the buffer difference is arithmetic and does not.

**The Python log checker was deleted on 2026-09-21.** No stage or operator tool
called it. The readings in this page are historical, not a live check for
which kernel ran. The preset's requested flag is still recorded under
`runtime_flags`; it is not evidence that the kernel enabled flash attention.

### `/props` settles the build and the window, and cannot settle flash attention

`/props` is the right instrument for three questions and the wrong one for this
one. It carries no key matching `flash`, `attn`, `kv` or `buf` anywhere in the
document, and the five cases are byte-identical once the per-process
`media_marker` nonce is normalised out.

| `/props` field | Value on this run | What it settles |
| --- | --- | --- |
| `default_generation_settings.n_ctx` | 8192 | the effective window, at any verbosity |
| `build_info` | `b10444-5f754ea0e` | which build is actually running |
| `model_path`, `model_alias`, `model_ftype` | the file, `qwen3-5-9b-q4-k-m`, `Q4_K - Medium` | which bytes were opened, and under which alias |
| `total_slots`, `endpoint_metrics` | 1, `true` | the slot count and whether `/metrics` will answer |

The alias reads `qwen3-5-9b-q4-k-m` while `model_path` ends in
`Qwen3-8B-Q4_K_M.gguf`, because `--alias` comes from config and the weights came
from the environment in the recorded setup. The current serving owner
checks the verified weight path and alias together.

**`build_info` is worth taking.** It is the running process answering, where
`llama-server --version` is a second process that need not be the one serving.

### `/metrics` answers neither question

Fifteen series, and the whole document has the same SHA-256 at the default
verbosity, with `-fa on` and with `-fa off`. It counts prompts, tokens,
requests, slots and speculative decoding. It has no memory series and no
attention series, so it can say nothing about flash attention or about a buffer
size.

### What the recorded server start cost

**The preset controls the flag.** Current presets use `--log-verbosity` in
their `server` block. The shared TypeScript owner keeps the model's native
process output off the live workflow log; its bounded CloudEvents report
startup, readiness and shutdown instead.

**The old run kept logs as a job artifact.** A server start went
from 12 stderr lines and 1,085 bytes to about 206 lines and 16,011 bytes -
roughly 15 KB per start, on the readings in the table above. A daily run made
five starts across two roles when this was written, four work shards and the
visual planner. After the visual planner retired, four starts at that reading
would cost about 62 KiB. That was the cost of the old native stderr artifact.
The current `llama-server.log` artifacts carry safe serving diagnostics,
not the native loader dump; they are not published site bytes.

**Log verbosity is not a fingerprint input.** It does not change model
decoding. The [input contract](../../architecture/contracts/determinism.md)
owns what the run records.

## See also

- [../pipeline-cost.md](../pipeline-cost.md) - the figure this record puts in force, beside every other producer figure.
- [../documentation-structure.md](../documentation-structure.md) - what a benchmark record carries, and why a re-run replaces it.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #10, which is why every number here carries its conditions.
