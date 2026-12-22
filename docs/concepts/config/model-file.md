# The model's own file

**Last Updated**: 2026-12-22

What `config/` says about a set of weights: which model runs, what runtime
settings are declared for those exact bytes, how a turn is written for it, and
what sizes the corpus that trains the next one. Everything here is a fact about
one model, so it lives in one file of its own. Digest and Council each name a
preset in their own settings. What a knob is, and what is not one, is
[../config.md](../config.md).

## `config/models/<name>.json` - one file per model, and a pointer

Everything that is a fact about one set of weights lives in one file of its own: the repository, the revision, the digest, the flags its server is started with, the sampling values that go in a request body, how long one request may wait, and the one turn-envelope string no template can answer. `config/idhazh.json` carries `models_file` and nothing else about the model, apart from the digest's optional [`summarizer_reasoning`](#a-stages-reasoning-setting).

**The swap is that one line, and so is the revert.** Point `models_file` at another committed file and the run opens another model; point it back and the previous model's settings are still in its file. Before 2026-09-14 a swap was eleven lines edited in place in the file every other knob lives in, and a revert had to reconstruct the previous model's settings out of a diff.

**Retire a preset without deleting it.** Move any live pointers first, then set
`summarizer.status` to `retired` and stamp the file with the edit's UTC date.
Omission means `active`, so older presets remain eligible. The shared launch
code refuses a retired preset before starting a new managed server. It can
still be read or downloaded; this does not stop a running server or change
past run records. Set it back to `active` to make it eligible again.

`models_file` is spelled relative to `config/` and its grammar pins it to `config/models/` and to `.json`, because the value is an operator's edit that becomes a path this build opens (`CLAUDE.md` section 2). It is required. A fresh clone reads the committed selection from `config/idhazh.json`; source code selects no model file.

Recorded template checks remain tied to the model that produced their bytes,
not the current selection.
Server-setting checks accept the runtime's short and long flag spellings.
The runtime-sweep utility has its own command-line options; these are not
direct server flags. Its server launch must still use the shared argument
builder.

Maintainer ruling, 2026-10-24: remove the turn-envelope, measurement
and two-call pipeline test modules. This gives up their dedicated coverage,
including stale tokenizer-reading checks in CI. The recorded measurements keep
their original model identity; `backend/utilities/measure_budgets.py check`
still reports stale readings when an operator asks. Judge tests cover role
selection, verdicts and reasoning results without asserting runtime-specific
output-limit or decoding keys. Request-builder tests own those wire details.

**`config/idhazh.json` still carrying a `models` block is refused by name**, and refused rather than lifted onto the new file: a lift would read one model out of the old block while `models_file` named another file, and the run would stand a server up on whichever won.

**Both files travel with the run.** `Settings.digests` records the pointer file and the model file it names, because the pointer moving and the file it points at being re-tuned are two different edits and a record that held only one of them could not tell them apart.

## Council selects its own preset

Set `models_file` in `config/judges/content-similarity-judge.json` to a
committed preset relative to `config/`. Naming the same preset as Digest is
allowed, but it must be explicit. Missing or invalid selections stop Council
before work is prepared. Restore the previous judge pointer to roll back;
neither edit changes `config/idhazh.json.models_file`.

The judge may set `server_overrides` for context size and RAM cache. Council
checks the selected judge's override before preparing work and uses the
result for both its owned server and the judging client. An override replaces
any equivalent short or long preset flag; writing both forms in the override
is an error. The explicit judge runtime loader, used for offline evaluation
and call measurement, applies the same overrides. Omission leaves the preset
unchanged. Digest, other judges and callers loading only the preset do not
inherit the overrides.

The content-similarity judge uses a 16,384-token context instead of its
preset's 32,768 tokens and disables its RAM cache (4,096 MiB in the preset).
These overrides free memory on judging runners. A smaller context does not
shorten a given prompt or establish a faster generation rate. The Digest and
content-similarity presets use `f16` KV cache with
`--flash-attn on` so CPU attention keeps split-KV decode and tiled prefill.

Existing presets call the served entry `summarizer`. That is the preset's
format, not a fallback to Digest, and the older optional `judge` block does not
select Council weights. Use a preset that supports the judge's template,
tokenizer, verdict grammar and selected-token probabilities and fits the
Council runner. Model identity remains in the verdict history.

### Design rationale

Maintainer approval, 2026-10-24: a valid compatible model file must
work without a source, schema, fixture or model-list edit. The selected entry
owns server flags, sampling, template variables and optional inline reasoning
delimiters. `chat_template_kwargs` passes additional variables unchanged; it
cannot repeat the reasoning switch. A response uses the runtime's
`reasoning_content` channel first. Only an explicit `reasoning_delimiters` pair
enables legacy inline handling; null selects no inline parser. `thinking_close`
also declares whether to enable reasoning, unless a stage's
[`reasoning` setting](#a-stages-reasoning-setting) says otherwise. The chat runtime closes reasoning and
constrains the answer within the same request.

This removes source defaults, not runtime compatibility checks. Missing files,
invalid settings, an unreadable template or a decoder that ignores the output
schema still fail by name. It does not select new weights or change measured
tokenizer ratios, performance tests, encoders, evaluation tools or fine-tuning.

The alternative was to leave the block where it was and make the swap a careful multi-line edit with a checklist. It was rejected because the checklist is the failure: the summarizer moved from the 8B to the 9B on 2026-08-27 and the settings block did not move with it, which is the incident the `declared_for` rule below exists for. A rule that catches a half-done edit is worth having; not needing the edit is worth more.

The second alternative was one file holding every model, keyed by name, with the pointer naming a key rather than a file. It was rejected because an alternate model would then be an edit to the same file as the active model, so an invalid entry could break the model that is running. Ruled by Fowler, 2026-09-14.

**The `sampling` block is sent whole, and the file is the only place a sampler is named.** Three keys were wired one at a time until 2026-09-23 - `temperature`, `top_p`, `seed` - through a table whose rows for those three mapped each name to itself. A fourth key validated and was dropped in silence, and the request the server really answered carried thirteen: the other ten were llama.cpp's own choices and no diff of ours could move them. The block is now splatted into the request body, so naming one more sampler is a key in this file and no code edit, and a key this runtime does not accept is refused at request time with the key named.

The alternative was to add the ten missing keys to the table. It was rejected because the table is the cost: it would be paid ten more times now and again for every parameter llama.cpp, vLLM or Ollama adds on their own schedules, while buying nothing a schema does not already give. A translation table across those three runtimes was rejected for the same reason one level up - a per-key map maintained against three projects that each change their parameters without telling us.

What the splat may not do is reach a decode control. `response_format`, `json_schema` and `grammar` are how an injection is stopped from changing the shape of a reply, so each route refuses a sampling key that re-spells or disables its own control, and the set of refused keys is declared beside the control rather than in one list somebody has to remember. The refusal runs when the config loads as well as when a body is built, so an operator reads a message about the file they just edited rather than one about a request body, four hundred seconds into a run.

**The reasoning switch is llama-server's own key, so no model file names it.**
The server reads `chat_template_kwargs.enable_thinking` as a boolean, its
`--reasoning on|off` flag sets that same key, and it passes `enable_thinking` to
every chat template it renders. A request therefore sets `enable_thinking` to
whether the entry declares `thinking_close`, unless its stage carries a
[`reasoning` setting](#a-stages-reasoning-setting) (the digest's is optional), which decides instead. The
key is one named constant per language, `THINKING_SWITCH_KEY` in
`backend/idhazh/contracts/knobs/models.py` and in
`packages/common-contracts/src/build-reasoning-request-fields.ts`, and
`services/summary-generator/test/model-runtime.test.ts` holds the two equal. A
file still carrying `thinking_kwarg` is refused by name, and
`chat_template_kwargs` cannot repeat `enable_thinking`, so the switch has one
owner. A model whose template reads a differently named variable sets it in
`chat_template_kwargs`; every request still carries `enable_thinking`, which that
template ignores, and the model runs only at the setting written there.

The alternative was a per-model declaration of the switch's name. It was
rejected because it was a hand copy of runtime behaviour held in two languages,
and every committed model wrote the same key.

**An output limit is not a shape control.** Chat requests use
`sampling.max_tokens` or the chat default of 8,192 output tokens when it is
omitted. See the
[Digest answer and reasoning budgets](../../architecture/summarize/prompt.md#the-output-budget)
for how the worker fits the requests. The limit does not replace reply schema
validation or make a truncated answer complete.

**What the preset pins.** It declares weights and settings, not a runtime
build or the runtime's default sampler order. Build selection and verification
belong to the [CI model runtime policy](../../reference/ci-model-runtime.md).

**The slot is named for what fills it.** `models.summarizer` became `models.summarizer` on 2026-09-23: a slot holds a model, so its key is a noun (`CLAUDE.md` section 1a), and the verb named the job the model does, which is the one thing the key beside it already said. The role string a run records did not move - `summarize` sits in 127 places across 35 published run records - so what moved is the config key and the python name beside it, exactly as the retired visual planner's did.

## A stage's `reasoning` setting

A stage that sends chat requests says in one setting whether its model thinks
before it answers. That is the model's hidden thinking, and it is not the
content-similarity judge's `explanation`, the short note that judge may write
after NO or UNCLEAR.

The words are llama.cpp's own:

| Setting | What every request does |
| --- | --- |
| `{ "mode": "off" }` | Sets `enable_thinking` to false, so the model does not think |
| `{ "mode": "on" }` | Sets `enable_thinking` to true, with no cap on the thinking |
| `{ "mode": "on", "budget_tokens": 128 }` | Sets `enable_thinking` to true and `reasoning_budget_tokens` to 128: after that many tokens the server closes the thinking and the model answers |

`budget_tokens` is a whole number of at least 1, or left out for no cap. `null`
and 0 are refused, because a stage that wants no thinking says `off`.

**`on` needs a preset that declares `thinking_close`.** That field is what the
model writes when it stops thinking, so a preset without it cannot think. A
stage that says `on` against such a preset is refused by name instead of run
with thinking off, because nothing downstream would show that its setting and
its requests disagree.

The shape is declared once per language: `ReasoningSetting` in
`backend/idhazh/contracts/knobs/reasoning.py` and `ReasoningSettingSchema` in
`packages/common-contracts/src/declare-reasoning-setting.ts`. Two tests run the
same cases under the same names to keep them equal ([what holds the copy in
step](../../architecture/contracts/schemas.md#what-holds-the-copy-in-step)).
`buildReasoningRequestFields` puts the switch and the budget into a request
body.

The model-guardrails judge carries the setting as `reasoning` in
`config/judges/model-guardrails-judge.json`
([the judge](../../architecture/summarize/model-guardrails-canaries.md#nightly-cross-family-council-judge)),
and the content-similarity judge carries it as `reasoning` in
`config/judges/content-similarity-judge.json`
([that judge's settings](content-similarity-judge.md)).

### The digest's setting is optional

The digest carries the setting as `summarizer_reasoning`, at the top of
`config/idhazh.json` and not inside `summarize`, because that block is prompt
text. It takes `off` or `on` and no `budget_tokens`: the digest does not cap
thinking separately, and the model file's `sampling.max_tokens` bounds the
whole reply, so a budget is refused by name. A `null` is refused too, because
absent is the one spelling of no setting.

| `summarizer_reasoning` | Whether the digest thinks |
| --- | --- |
| absent | The preset decides, exactly as it did before the setting existed: the digest thinks when the preset declares `thinking_close` |
| `{ "mode": "off" }` | It does not think, even when the preset declares `thinking_close` |
| `{ "mode": "on" }` | It thinks. A preset that declares no `thinking_close` is refused by name |

`thinking_close` stays the marker the model writes when it stops thinking and
the preset's own declaration that it should, which is what absent follows. The
derived turn markers carry it only when the run thinks, so the envelope's digest,
the reply opening and the room a reply budget reserves follow the decision with
no flag beside them ([the envelope](../../architecture/summarize/model-boundary.md#which-side-each-fact-lives-on)).

**The committed config leaves the key out, and that is the point of it.** A
pipeline trial names another preset by moving only `models_file`, so a committed
`off` would silently stop every thinking preset a trial selects, and a committed
`on` would refuse every plain one. Absent lets each preset keep its own choice.
The model's dump leaves an unset key out, so the check that the committed file
names every knob it owns does not ask for it
([the rule](../config.md#the-file-names-every-knob-it-owns-and-a-default-is-a-floor-rather-than-a-hiding-place)).
`Settings.digests` records `config/idhazh.json` whole, so setting the key moves
that file's recorded digest.

Python refuses `on` against a preset without `thinking_close` when it loads the
config, and the TypeScript runtime loader refuses it for the digest and for the
planted-canary summarizer, which follows the digest's decision. Both carry the
same sentence, and one test in each language holds the two equal. The judges
keep their own refusals, which name their own settings. Summary evaluation
(`tools/summary-eval`) evaluates a preset's own declaration: it reads
`thinking_close` from the preset it is given and never reads this key.

## The model references are the only values in `config/` with no default

There is no honest default for "which weights" - a wrong guess would silently run the wrong model rather than failing. A reference names the repository, the file, and the `revision` those bytes were uploaded in; the revision is what makes the recorded `sha256` mean anything, because a download that named a branch would get whatever was uploaded last. No workflow keeps a copy of any of it: `digest.yml` and `idhazh-pipeline-tests.yaml` follow `models_file` to the active model file, read `summarizer` out of it, and use the result to load the weights ([../../reference/github-actions.md](../../reference/github-actions.md)).

Companion `file` values are relative POSIX paths, not just filenames. The
download URL and the local path preserve every directory segment. Each segment
starts with an ASCII letter or digit and contains only ASCII letters, digits,
dots, underscores or hyphens; absolute paths, traversal, backslashes and shell
syntax are refused before download or launch. The native contract and the
pre-install workflow reader share this grammar through a named binding test.

Existing declarations and recorded run payloads remain valid without migration.
Preserving the path lets a companion load from a nested location at its pinned
revision without changing its digest or size.
This section stays here because companion locations are part of the model
reference, not a separate configuration concept.

**Six spellings were retired on 2026-09-13, and a file still carrying one is
refused by name.** Plan 11 row #6 deleted `models.visual_planner`,
`run.two_calls_per_item`, `run.visual_planner_budget_minutes` and
`finetune.student` in one commit, and the two older names that used to migrate
into two of them - `models.route` and `run.route_budget_minutes` - went with
them. The small model they configured is gone. The work stage uses the
summarizer weights for both the summary and any
[separate visual request](../../architecture/publishing/visuals.md).

A rename would have been worse than nothing here. `models.route` used to be read
as `models.visual_planner`, so leaving that migration standing would take an
operator's block, file it under a key nothing reads, and raise nothing. Every
one of the six is now refused with its own name and the sentence "is gone and
nothing replaces it" - because nothing does, and pointing a lost operator at a
successor that is also missing is the same defect one level down.
The remaining training-only `finetune` block was retired with Python harvesting
on 2026-12-06. Older app configurations discard it; current configurations
refuse it. The independent summarizer model and reference dataset are unchanged.

**The refusal only covers a reader that goes through the contract.** A
workflow step reading the raw JSON, or resolving a `models` key by attribute
name, sees the file and not the model - so `digest.yml`,
`idhazh-pipeline-tests.yaml` and `backend/utilities/model_runtime.py` move with
the key rather than relying on the contract. Retiring a key without moving
those readers breaks the next scheduled run. The same applies to the pointer:
those readers follow
`models_file` to the model's own file rather than naming that file, so a swap
stays one line for them too.

## Runtime settings

The entry's `server` block carries runtime flags; `sampling` carries request
decode values. Each model has its own blocks, so changing the model also
changes the settings that travel with it:

- `n_ctx`, `n_threads`, `n_batch`, `n_ubatch`
- `n_parallel`, `n_threads_batch`
- `cpu_range`, `cpu_strict`
- `startup_warmup`
- `metrics`
- `flash_attention`
- `load_mode`, `repack`
- `cache_type_k`, `cache_type_v`
- `priority`, `poll`
- `checkpoint_min_step`, `ctx_checkpoints`, `cache_ram`
- `cache_prompt`, `slot_prompt_similarity`
- `jinja`, `reasoning_preserve`
- `temperature`, `top_p`, `seed` and every other key the `sampling` block holds
- `request_timeout_minutes`, which is a field of the entry rather than a key in
  that block: it is how long the client waits, so it never goes on the wire
- `declared_for`

Server keys and values reach runtime argv verbatim, in their declared order.
An omitted key leaves the runtime's default; a null value emits a bare flag,
not an omitted option. The context setting is required because the pipeline
computes on it. Prompt caching uses the positive or negative bare switch;
`--no-cache-prompt` also disables request-side caching.
`"--load-mode": "mmap+mlock"` emits `--load-mode mmap+mlock`; `-lm` is an
equivalent spelling, not a different setting.

Shared setting and fingerprint readers derive aliases from the packaged
[recorded server help](../../reference/ci-model-runtime.md#what-the-build-accepts-is-recorded-not-re-asked).
They retain the existing recorded keys, including short fingerprint keys.
Config preflight refuses duplicate aliases, even with equal values, and
opposing consumed switches. Unknown unrelated flags remain the runtime's
responsibility. Interpretation never rewrites the model's server block or argv.

Do not enable `--spec-type draft-mtp` on 2-physical-core CPU runners.
Speculative verification at small batch sizes (`M = 4`) misses x86 tiled GEMM
thresholds, multiplies recurrent-state copies on hybrid models, and runs the
vocabulary output head on every draft pass, causing a net decode slowdown and
higher resident memory even at moderate acceptance rates. Remove the draft
head from `companion_files` when disabling draft decoding, so the runtime
neither downloads nor passes a file it does not use.

Keep `--cache-type-k f16` and `--cache-type-v f16` with `--flash-attn on` on
CPU runners. Quantized KV (`q8_0`) can disable
both CPU split-KV decode and tiled flash-attention prefill, forcing per-head
dequantization across the context on every generated token.

Use `--threads 2` with `--threads-batch 4` on 2-physical-core / 4-logical-vCPU
runners, and omit `--cpu-range` and `--cpu-strict`. Single-token decode is
memory-bandwidth and barrier bound and runs faster on one thread per physical
core than oversubscribed across SMT siblings, while batched prefill stays
compute bound and benefits from all four logical threads. Omitting `--cpu-range`
and `--cpu-strict` lets the OS scheduler place the two decode threads on
separate physical cores instead of pinning CPUs 0 and 1 onto SMT siblings of
the same core. Omit `--prio 1`, which Linux refuses on unprivileged runners.

Earlier alias-blind recording could report long-spelled flags as
`runtime-default` or omit an item setting. Corrected fingerprints may therefore
change without a runtime setting changing. Historical records remain valid and
unchanged; no reader infers missing values from current config.

The daily worker logs its locked-memory limits and raises them with
`sudo prlimit --memlock=unlimited --pid $$` inside the script that starts the
server. The command targets that script's own shell, and the server inherits its
effective limit; a separate workflow step would not carry it over. Each limit
command captures its error and only warns on failure. Other startup errors
still stop the job. The log records the effective limit after the attempt,
not a claim that the operating system locked the model's pages.

`declared_for` is not a sweep knob. It is the sha256 of the entry it sits on,
and `idhazh.config.refuse_a_model_nothing_could_run` refuses a file where the
two disagree - so the settings and the markers travel with the weights or the
config does not open.

`--metrics` is written into every committed file and makes llama-server
publish its counters on `/metrics`. Two of them are what a run is read by:
`llamacpp:n_tokens_max` is the highest context the server ever saw, so it says
how close the day came to the window; `llamacpp:n_busy_slots_per_decode` is the
average number of slots busy per decode, so it says whether batching happened at
all. Without the second, a concurrency measurement that shows no gain cannot
separate "more slots did not help" from "more slots were never used". The
endpoint is llama-server's own loopback surface inside a CI job. No reader
reaches it, so Guardrail #1 is untouched. `digest.yml` reads it once at the end of
each `work` job, keeps the raw body in that shard's runtime artifact, and
commits the counters that matter onto that shard's row of the host-fingerprint
ledger -
the artifact keeps them for two days and the row keeps them forever, which is
what makes the read rate on
[../../architecture/summarize/throughput.md](../../architecture/summarize/throughput.md)
checkable rather than merely reported.

Turning `metrics` off is therefore not free any more. It costs the log lines it
always did, and it also leaves every later run's counter row empty, so the
reconciliation has nothing to hold the ledger against.

An omitted `--parallel` and an explicit `--parallel 1` are not the same runtime.
Omission lets llama.cpp pick its slot count and report unified KV; an explicit
value passes that flag and turns unified KV off. The context each request
gets is unchanged at `n_parallel: 1`, because non-unified KV divides `n_ctx` by
`n_seq_max` and `n_seq_max` is then 1. Source: llama.cpp `common/arg.cpp` and
the `-kvu` help text, read 2026-08-25; both behaviours appear in the run logs
recorded at [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md).

A knob's presence is not evidence that it improves a run. Maintainer-selected
settings remain labelled unmeasured until a runner measurement records their
hardware, date and spread in
[../../reference/pipeline-cost.md](../../reference/pipeline-cost.md). Setting a value
claims no speed, memory or quality gain on its own.

### The server holds the weights once and leaves memory to grow into

A hosted runner has 15.3 to 15.6 GiB of RAM and 3 GiB of swap, and the platform
chooses its CPU. Weight loading, repacking and prompt-cache settings in the
`server` block decide whether the model server stays inside that memory across
both AMX and non-AMX CPUs.

**Never combine `--load-mode mmap+mlock` with weight repacking.** When repacking
is active (`CPU_REPACK` for `Q4_0`, `Q4_K`, `IQ4_NL`, `Q2_K` on x86, or `AMX`
for K-quants on AMX-capable Intel hosts), `llama.cpp` allocates a separate
repacked weight buffer. Under `--load-mode mmap+mlock`, `mmap` also maps and
pins the original GGUF file in RAM, occupying roughly twice the weight size and
driving 16 GiB runners out of memory.

Two safe combinations keep weights at `1.0x` RAM on every CPU:

- **For x86-repackable quantisations (`Q4_K_M`, `Q4_0`, `IQ4_NL`):** keep
  repacking enabled (omit `--no-repack`) and set `--load-mode none` (or
  `--load-mode mlock` where it disables mapping).
  Weights load once into the repacked buffer with no duplicate file mapping,
  preserving x86 repacked SIMD throughput on AMD and Intel hosts alike while
  maintaining safe memory headroom on AMX hosts. The mixed `UD-Q4_K_XL`
  Gemma presets also use `none` so tensors that can be repacked do not retain
  a second mapped copy.
- **For `Q5_K` or `Q6_K` files:** `llama.cpp` has no general x86 `CPU_REPACK`
  kernels for these formats (ARM NEON only), and Intel AMX `tinygemm` is slower
  at single-token decode than standard x86 kernels. Keep `--no-repack` on
  `Q5_K`/`Q6_K` presets so every host uses one weight buffer and consistent
  decode paths.

**The context and prompt cache have separate limits.** The committed presets
use `--ctx-size 32768` to limit the live context. `--cache-ram` caps saved
prompt states beside the weights, live context and worker. The preset cap is
4,096 MiB to leave headroom for the worker without giving up prompt reuse.

`--ctx-checkpoints` and `--checkpoint-min-step` are not memory settings to trim.
A recurrent model reuses a prompt prefix only through its checkpoints, and fewer
of them multiplies prompt-processing time on the slowest hosts.

Re-check runner memory headroom by joining `item-health` memory columns to the
host fingerprint's `flags` on `amx_tile`.

### A model swap can no longer inherit settings nothing declared for it

Until 2026-09-09 there was one `models.inference` block and both roles were
served on it. Editing `models.summarizer` to name a different repository, file,
revision and digest raised nothing at all: the config loaded, `llama-server`
started on the old numbers, and the run published a whole
plausible day. **It is not hypothetical.** The summarizer moved from the 8B to
the 9B on 2026-08-27 and the block did not move with it, and the 4B visual
planner has run on the summarizer's window and the summarizer's 22.1-minute
request bound since the role existed.

The settings therefore sit on the entry, and the entry carries `declared_for`.
One digest answers for the settings and the markers together, because both are
measurements about one model and the repair is the same sentence. Two shapes of
swap, and it covers both:

- An entry with no settings of its own does not fall back to any. It names
 measured weights and declares nothing they were derived against, and the
 mismatch is refused by name.
- An entry edited in place keeps its settings, and `declared_for` still names
 the old digest. That is the shape a real swap takes, and it is the one a
 per-entry block alone would not have caught.

Both digests absent is legal and means an entry nobody has measured yet. Nothing
runs on one: `idhazh.fingerprint.build_inputs` already refuses to record a run
whose weights have no recorded digest.

### The turn envelope sits on the entry too, and obeys the same rule

Seven strings decide where a turn opens and closes, how a reply begins, and how
this model is asked to reason. They
lived in `backend/idhazh/prompts/turn_markers.json` until 2026-09-13 - one
global file with no model key, in a package this project writes, holding a fact
about somebody else's weights. A model whose turns differ was a source edit, and
a swap that left them behind raised nothing. Six of them are now read off the
running model's own template and typed nowhere, and the one that cannot
be - `models.<role>.thinking_close` - sits on the entry, where `declared_for`
pins it to its `sha256`. The variable that switches reasoning is not one of
them: it is llama-server's own `enable_thinking`, the same for every model.

| Marker | What it is | Where it comes from |
| --- | --- | --- |
| `turn_opening` | opens a turn, with the role substituted into it | the template |
| `turn_closing` | closes a turn | the template |
| `reply_opening` | where the model starts writing, reasoning off | the template |
| `reply_opening_thinking` | the same, reasoning on | the template |
| `system_role` | whether this model gives the system block a turn of its own or folds it into the first user turn | the template |
| `system_joiner` | what separates the two blocks where it folds | the template |
| `thinking_close` | what the model writes when it stops reasoning | the entry |

**A template the derivation cannot read refuses the run before item work**, and
that is what replaced the rule that the four strings were required and had no
default. The failure being guarded against did not move: a prompt with no turn
structure renders cleanly, the decoder's grammar still accepts it, and the only
symptom is worse summaries. What moved is who can be wrong. A hand-typed marker
was wrong silently; a template that spells a role its own way, or writes an
opening carrying no role at all, is named in the refusal.

**What is per model is the envelope, never the words.** The instructions stay
one set for every model - a per-model prompt would hide every wording change
inside the swap that carried it, and would combine two changes in one result
([../../architecture/summarize/model-boundary.md](../../architecture/summarize/model-boundary.md)).

**The recorded shape did not move.** `run_manifest.ModelUse` embeds `ModelRef`,
which is what a run recorded; the envelope sits on `ModelEntry`, which is what a
person declares. No `model_ref` a run has ever written carries markers, and
requiring them there would stop this build reading yesterday's day (`CLAUDE.md`
section 11). What is given up is that `run.json` never says how the turns were
written - `RunRecord.inputs.prompt_sha256` digests both turns rendered through
them, so a marker that moved still moves the stamp. Ruled by Fowler,
2026-09-13.

**The stamp did not move.** `declared_for` reaches no field of
`PipelineInputs`, so `pipeline_fingerprint` is byte-identical
across this change and every committed row stays comparable
([../../architecture/contracts/determinism.md](../../architecture/contracts/determinism.md)).
Digesting it would have moved the stamp on a swap that `model_sha256` already
moves.

## Independent corpus configuration

Clean article storage has no model dependency. Its capacity and monthly
replacement policy live in
[dedicated harvester config](../../reference/harvest-corpus-api.md).
History cleanup cadence and retention remain in
[Gardener's declaration](idhazh-gardener.md#the-history-declaration-corpus-squash),
with a separate UTC checkpoint. The independent `reference_dataset` block keeps
its frozen split floors.

The retired training window was measured on 2026-08-27 at 2.9 KB compressed per
row. That historical reading describes the old prompt-and-answer format, not
the current clean article parts. `hf_base_repo` remains optional model metadata;
retiring the notebook does not change the independent summarizer.

## See also

- [../config.md](../config.md) - what a knob is, and what is not one.
- [../../reference/github-actions.md#pipeline-tests](../../reference/github-actions.md#pipeline-tests) - where model inference runs.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - what a run on these settings has actually cost.
- [../../architecture/summarize/model-boundary.md](../../architecture/summarize/model-boundary.md) - what is per model and what is not.
- [summary-length.md](summary-length.md) - the length the prompt asks for, which is editorial rather than per model.
