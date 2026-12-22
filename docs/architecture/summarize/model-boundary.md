# The model boundary

**Last Updated**: 2026-12-22

How the summarizer stays generic while the model behind it changes. This page
owns the shape of the boundary - what crosses it, which side each fact lives
on, and what proves the two sides agree. The prompt's wording is
[prompt.md](prompt.md); what a call costs is [throughput.md](throughput.md).

## The shape

The app hands over article text, its own instructions and its own output
schema, and gets back a payload in its own shape. Between those two points sit
two thin pieces of model-shaped code. Nothing else in `backend/` knows which
model is loaded.

```mermaid
flowchart LR
  subgraph app_in["The app - knows no model"]
    direction TB
    A1["article text<br/><i>sanitized once, at the trust boundary</i>"]
    A2["the instructions<br/>named files under config/prompts/"]
    A3["the output schema<br/><i>native contract, current-item choices</i>"]
  end

  subgraph shim_in["Inward shim - typed chat messages"]
    direction TB
    S1["assign explicit roles<br/><i>instructions, source, answer history</i>"]
    S2["runtime renders the template<br/><i>model-owned turn and reasoning markers</i>"]
    S3["build the request<br/><i>schema, prompt cache, budgets</i>"]
    S1 --> S2 --> S3
  end

  subgraph engine["llama-server - one process, one model"]
    direction TB
    M1["grammar masks the logits<br/><i>schema converted to a grammar</i>"]
    M2["decode"]
    M1 --> M2
  end

  subgraph shim_out["Outward shim - parse_completion"]
    direction TB
    O1["read either reply envelope"]
    O2["drop the reasoning block"]
    O3["validate against the native reply model"]
    O1 --> O2 --> O3
  end

  OUT["Summary payload<br/><i>the app's own shape again</i>"]

  A1 --> S1
  A2 --> S1
  A3 --> S3
  S3 -->|"messages and response_format"| M1
  M2 -->|"reply bytes"| O1
  O3 --> OUT

  ENTRY["config/models/&lt;slug&gt;.json<br/><b>every model-shaped fact, in one file</b><br/><i>weights, turn envelope, window, budgets</i>"]
  ENTRY -.->|declares| S1
  ENTRY -.->|declares| S2
  ENTRY -.->|declares| M1
  ENTRY -.->|declares| O2

  style shim_in fill:#eef2ff,stroke:#4c6ef5
  style shim_out fill:#eef2ff,stroke:#4c6ef5
  style ENTRY fill:#ebfbee,stroke:#2f9e44
```

Dotted lines carry no data at run time. They are declarations - the entry
saying what the shims must do.

## Which side each fact lives on

The line is between the **envelope** and the **content**, and it is the whole
design.

| Fact | Side | Why |
| --- | --- | --- |
| How a turn opens and closes | Envelope, per model | Different between model families; nothing this project wrote decides it |
| How an assistant reply opens | Envelope, per model | A generation prompt ends with more than a role header, and what it ends with is the model's |
| Whether a system role exists, and where its text goes when it does not | Envelope, per model | A turn topology. The bytes do not change; their address does. `turns.system_role` is a closed choice of two, and `turns.system_joiner` is what separates the two blocks when they share a turn |
| Whether reasoning is wanted | Envelope, per model | `thinking_close` declares it, and every request sets llama-server's `enable_thinking` to match, unless the digest's optional [`summarizer_reasoning`](../../concepts/config/model-file.md#the-digests-setting-is-optional) says otherwise. The derived markers carry `thinking_close` only when the run thinks, so no flag sits beside it. That key is the server's own and the same for every model, so no file names it; the chat runtime uses its own template to close the reasoning |
| Additional template variables | Envelope, per model | `chat_template_kwargs` is sent unchanged during derivation and chat requests, so the template that was checked is the template that runs. A template that names its switch differently sets that variable here, and then runs only at the setting written; it cannot repeat `enable_thinking` |
| Legacy inline reasoning delimiters | Envelope, per model | `reasoning_delimiters` is an explicit nullable pair. No parser chooses syntax from a model name |
| The window, the batch sizes, the budgets | Envelope, per model | Measured against those weights, and pinned to their digest |
| **Which architecture the weights carry** | Envelope, per model | `arch` is the `general.architecture` key written inside the GGUF - `qwen35` for the configured weights, `gemma4` for a Gemma 4 entry. Required with no default: an entry that inherits the incumbent's architecture is claiming something nobody checked. Case 4 reads the key back out of the file the server was pointed at, a few kilobytes of header rather than a second download, and refuses when the two disagree - the one case where the digest, the alias and the filename all agree and only the words get worse |
| **Which weights the settings were set for** | Envelope, per model | `declared_for` holds the entry's own `sha256`, and load refuses a mismatch. The failure it stops is five strings edited in place - repo, file, revision, digest and id - with the settings underneath them untouched. Not hypothetical: the summarizer moved from the 8B to the 9B on 2026-08-27 and the settings block did not move with it. The markers need no such pin since 2026-09-21, because the server derives them from the template the weights carry |
| **Which control tokens the sanitizer strips** | **Content, global** | A forged turn is written in whatever syntax the attacker picks, so a pattern that knew only the model in use is a pattern an attacker walks around. See below |
| **The instructions** | **Content, global** | See below |
| **The output schema** | **Content, global** | It is the one control that survives an injection, and a per-model control is a per-model hole |

### Why the control tokens are global and the refusal is not

The sanitizer is the control that keeps a forged turn out of an article
(Guardrail #11), and it is the one model-shaped fact that does **not** move onto
the entry. An article is fetched once and read by whatever is loaded, and the
attacker picks the syntax - so a pattern derived from the configured entry's own
markers would defend the one family nobody was attacking. The pattern knows
seven families: ChatML and its pipe-delimited descendants, Llama 2's instruct
brackets, markdown role headers, DeepSeek's fullwidth-pipe tokens, Mistral's
bracket directives, the bare angle-bracket token Gemma and Nemotron use, and the
reasoning channel the incumbent opens its own replies with. The pattern has one
spelling, in the shared `source-text` module that the planner and the guardrails
runner import and that Python reaches over the machine listener
([../sources/trust-boundary.md](../sources/trust-boundary.md)).

That list cannot be complete - somebody ships a new family every few months - so
the per-model half is a **refusal, not a pattern**. The model-server entry proof
renders every marker the model's own template writes, asks the cleaner
(`why_a_forged_turn_would_survive`, the listener's `check-turn-marker` route)
whether the pattern strips it, and stops the run naming the marker when it does
not. An unknown family is then refused before the first article rather than an
open turn boundary on it.

It asks two questions, because either alone lets a marker through. **Is the
marker recognised at all** - one the pattern never matches is one an article may
write out in full. **Is anything structural left** - a marker matched only in
part leaves its delimiters behind. The second question is what refuses a model
whose turn boundary is ordinary words, `USER: `, and that refusal is the right
answer rather than a gap: a pattern wide enough to strip it would strip a line
of dialogue out of an article.

### Why the instructions never become per-model

The run stamp would go blind. `prose_changed_alone` reports nothing whenever
the model digest moved. Per-model wording means a prompt edit made *because*
the new model needed it is permanently invisible - hidden inside the swap that
carried it. The one alarm that survives a model change stops working on exactly
the day it is needed.

A model with no system role is the case that looks like an exception and is
not. The same bytes go to a different address: `turns.system_role` says which
address, and the configured text under `config/prompts/` is untouched either
way. [Prompt ownership](prompt.md#the-prompt-is-a-template-not-a-text) keeps
those files relative to the selected configuration, separately from the model.

## Two shapes, and which one a run writes down

The entry is two things at once, so it is two contracts.

| Shape | Who writes it | Carries |
| --- | --- | --- |
| `ModelEntry` | a person, in `config/` | the weights, the runtime settings, **and the turn envelope** |
| `ModelRef` | a run, into `run.json` | the weights and the runtime settings |

The envelope is required on the declared shape and absent from the recorded
one. Required, because an entry that forgets its markers must fail rather than
inherit the incumbent's: inherited markers render a prompt with no turn
structure that the grammar still accepts, so the only symptom is worse
summaries. Absent from the record, because no `model_ref` a run has ever
written carries markers, and a required field there would stop today's build
reading yesterday's day (`CLAUDE.md` section 11).

What that gives up is that `run.json` never says how the turns were written.
It is paid for by `RunRecord.inputs.prompt_sha256`, which digests both turns
**rendered through** the envelope - so a marker that moved still moves the
stamp, and `prose_changed_alone` still has something to compare. Ruled by
Fowler, 2026-09-13.

**The same split is why the recorded shape carries no markers at all.** A run
written before 2026-09-14 carries no envelope, so a field required there would
stop today's build reading yesterday's run. Since 2026-09-21 there is nothing to
require either way: six of the seven markers are read off the model's own
template at server start and written nowhere, and the one that cannot be -
`thinking_close` - sits on the entry under the one
`declared_for` pin, where somebody can act on the refusal.

The envelope reached the entry on 2026-09-13. Before that it was one global
file, `backend/idhazh/prompts/turn_markers.json`, with no model key - so a
model whose turns differ was a source edit. The lookup is keyed by the entry
now. Config load checked that path for a returning file
until 2026-09-21; the check went because nothing can recreate the file, and a
guard against an event with no mechanism is nine lines nobody can trigger.

## The inward shim

Three steps, all reading the entry and never a model name.

1. **Assign explicit roles.** Instructions occupy the system role and sanitized,
   fenced source occupies the user role. A follow-up carries the original roles
   and a sanitized assistant answer, never its reasoning.
2. **Let the runtime render.** The server's own chat template places and wraps
   those roles and applies the entry's template variables. Derived markers
   reconstruct captures and input fingerprints, not outbound prompt strings.
3. **Build the request.** Attach the output schema, ask for the prompt cache,
   and set the budgets. Request-only choices may narrow the native shape: the
   answer about a chart is held to the forms and rows the request offered. The
   budget is the model file's response limit.

Digest sends both summary and optional chart requests as chat messages with
strict `response_format.json_schema`, so the runtime applies its own template.
The chart request retains the original system and user roles and follows them
with the sanitized summary answer and evidence-bearing user turn. Derived turn
markers reconstruct prompts for captures, measurements and input fingerprints;
they are not outbound Digest prompts. The system turn takes no article, so it
stays a reusable prefix across items.

The existing decoder checks also post chat requests, including the optional
visual reply check; they do not try native decoding as a fallback. Council and
the measurement utilities also use `/v1/chat/completions`. There is no native
request builder, native generation route or two-request reasoning executor.
Historical native completion replies remain readable.

## The outward shim

Thinner than the inward one, on purpose. The grammar has already forced the
reply into our schema, and a grammar is a runtime control that behaves
identically on any model. So only two things on the way out are model-shaped:
which envelope the runtime wrapped the reply in, and whether a reasoning block
is present and has to be dropped before anything reads it.

`parse_completion` separates reasoning once, before a summary or recovery
parser reads the answer. It reads the runtime's `reasoning_content` channel and
only parses an inline prefix when the selected entry declares its delimiters.
The transient `reasoning` and `inline_reasoning` fields remain distinct, so
existing runtime-channel flags and inline-word counts keep their meanings.
Delimiter text inside a JSON answer stays content. An unclosed prefix supplies
no answer and cannot become a published summary. The summary's answer and its
capture exclude reasoning; the runtime's call totals still include its cost.

The artifact analyzer does not load today's model to explain an old response.
For a historical inline reply, pass that response's pair with
`--reasoning-delimiters '<opening>' '<closing>'`; the raw response and its
recorded model identity stay unchanged.

The envelope is also where the runtime says why the decode stopped. Live chat
writes `finish_reason`; historical native responses write `stop_type`.
Three of `stop_type`'s words
translate - `limit` is `length`, and `eos` and `word` are both a decode that
ended itself, which is `stop`. **A word not in that set is carried through as
the server wrote it, and a reply that named no reason at all carries none.**
Both used to arrive as `stop`, so a novel ending and an unreported one reached
the census as an ordinary clean stop, with nothing left in the row to tell them
apart by (Guardrail #10). It is not an enum for the reason
`ItemHealthRow.summary_finish_reason` gives: the vocabulary belongs to
llama-server, and a row that would not validate because the runtime minted a
word would lose the whole item over a label.

The envelope also says which prefix-cache slot answered the call. Three fields
carry it, and all three arrive on the route the summarizer already posts to, so
reading them costs no extra request (measured 2026-09-15 on build
`b10598-56db501e7`, [pipeline-cost.md](../../reference/pipeline-cost.md)).

| Census column | Reply field | What it says |
| --- | --- | --- |
| `slot_id` | `id_slot` | which slot answered. `0` at `-np 1`, which is every committed model entry |
| `kv_tokens_at_start` | `tokens_cached` | what the slot holds once this prompt is in it - where the next call starts from |
| `prefix_shared_with_previous` | `timings.cache_n` above zero | whether this call read anything back out of the slot |

**The row uses the summary reply for these three columns.** That request opens
with the system turn each item shares, so a positive cache reading tells an
operator what the slot reused from a previous item. The optional visual
request continues the same item and has its own call counters; it does not
overwrite this reading.

`timings.cache_n` is read once, in `parse_completion`, and both
`summary_cached_tokens` and `prefix_shared_with_previous` come off that one
reading. A boolean derived anywhere else would be the same reading written
twice, and two writings drift (Guardrail #10).

**An absent field is null and never zero.** Slot `0` is a real slot, and a cold
slot really does reuse nothing, so a default would put a number nobody measured
on every row. A field the server sends as something that is not a whole number
is absent too: these fill an instrument column, and an instrument may not cost
an item.

Everything after that is the app's own validation.

## What proves the two sides agree

A declared envelope nobody checks is worse than a single global file, because
a wrong marker renders a prompt with no turn structure that the grammar still
accepts - worse summaries and no error anywhere. So the server is asked, once,
before the first item:

| Case | Question | Refuses |
| --- | --- | --- |
| 1 | Does our render match the server's own render of the same turns? | Compared as token ids, not bytes, so a leading sequence token is not counted twice |
| 2 | Does the schema still constrain the decode? | A grammar converter that quietly dropped a feature |
| 3 | Are the loaded weights the declared weights? | A repackaged model under a familiar name |
| 4 | Is the window inside what the model was trained for? | A short native window under a larger configured one |

None has a skip flag. The proof is what pays for declaring the envelope in
config at all. An unread proof refuses too: a server that will not answer, a
model list that names no trained length, or a weights file whose header cannot
be read stops the run exactly as a disagreement does.

Digest uses the [shared startup check](../../reference/ci-model-runtime.md)
after server readiness and before the first item. The shared reply, visual
and summary chat probes reuse one template derivation and its sanitizer
check, while still checking their own reply formats.

**Where each check reads its fact.** The running server answers with
`/apply-template` and `/tokenize` for the render, a completion reply for
grammar, and `/v1/models` for the trained length. The weights check reads
the file itself, because llama-server does not publish an architecture.

The digest launcher pins the model process it started. After shard work and
before teardown it reads that process's local `/metrics` once, with a bounded
response and deadline. It keeps the exact verified response for the existing
diagnostics and legacy host writer, even if a prompt series is missing. A
complete, valid pair of cumulative prompt token and time counters from that
same response supplies `serve-summarizer`. An exited process, missing series
or invalid pair leaves no serving row when there is no other measurement;
it does not change the digest outcome. When asked for native recording, the
same owner writes its measurement or `null` to a private workspace slot and
does not also file a legacy row.
The observed runtime logs tensor loading's start but not its finish as a
distinct event. Its reported load timer after the first evaluation
includes later work. Neither it nor the legacy startup markers or readiness
time supplies an exact weights-load value. The serving row leaves
`model_load_ms` null without emitting a warning, reserving
`Model serving observation` warnings for runtime capture faults.
`/props` carries the path, the alias, the file type, the build and the window;
`/v1/models` adds the vocabulary, the embedding width, the parameter count and
the trained length. Neither carries `general.architecture`, so the probe reads
that key off the front of the file the server was pointed at - a few kilobytes,
not a size that follows the model - beside the `/props` filename assertion
`digest.yml` already makes. The filename says which file; the header says what
that file is.

**The decoder checks use one-field constant replies on the chat route.** Each
derives its field from the current task's reply schema. Every one is capped at
`PROBE_OUTPUT_TOKENS` whatever `max_tokens` the model file declares, and each
sends a zero-token reasoning budget to a run that thinks, so there is room for
the constrained answer only if the server closes reasoning at once. These are
basic startup checks, not evidence that every construct of the full schema is
enforced.

Article-specific choices need a separate full-schema check: compile the actual
request with the selected build's native C++ converter and exercise complete valid and
invalid objects with the native grammar validator. Include a `none` answer, an
answer naming a row or a form the request did not offer, and a request with no
tables, not just one sampled valid reply. The stock validator's explicit validity verdict is the
result; its exit status alone does not distinguish an accepted object from a
rejected one. This model-free check proves native grammar acceptance, not
observed token masking, inference quality or useful visual selection.

## Design rationale

**Keep reasoning and the summary in one generation request.** The chat
runtime can close reasoning and enforce the answer schema in the same decode.
The worker reserves room for that answer instead of letting reasoning exhaust
the combined limit. It never feeds reasoning back as a second prompt. Chart
planning still runs separately so a chart failure cannot lose a summary.

**Request choices narrow selection, not the saved contract.** The call can answer only
`none` or a form on the request's forms line, and only a row code the tables show: the
request's schema holds `type` and `focus` to those values. Code builds the plan from the
answer, so the native `VisualPlan` is not changed by what a request offers. A request
described without its tables holds `focus` to the shape of a row code instead. The grammar
lists every offered row code, so its size follows the number of rows; schema/grammar size,
native conversion/initialization and peak memory are separate costs from prompt-token
capacity, and none is measured on this page.

**Tests describe behavior, not the selected model.** Generic tests supply
explicit turn markers, a reasoning marker and server flags. A new valid model
filename needs no fixture entry.
Recorded protocol responses keep the runtime and weights provenance captured
with them; current production settings must not change their inputs. Runtime
marker derivation and sanitizer refusals remain covered with fixed inputs,
including markers the boundary cannot safely accept.

**One complete file per model, never a merge.** A layered shape - global
defaults with per-model overrides - makes the same swap a one-line edit, so the
edit was never the argument. The cost is that no file contains the value that
won, and the two refusals that protect a swap would run against a product no
file holds. With one role configured, deduplication saves nothing. Revisit if a
second role becomes real.

**The envelope is data; the strategies are code.** Which placement a model
needs is a value. What "folded into the first user turn" means is a code path.
Expressing the second as data requires a template language in config, which is
a second renderer nobody tests.

**No free-form flag map on the entry.** It would put an operator-supplied
string onto a process argv and move flag spelling out of the single function
allowed to spell one. Every knob is a named field with a type and a default.

**No branch on a model's identity, anywhere under `backend/idhazh/llm/`.** A
branch on a value is configuration. A branch on an identity is a fork, and the
second one arrives within a release of the first.

**Reasoning stays inside one bounded chat request.** The runtime closes it
before applying the answer schema. Python never splices a thought into a second
outbound prompt or adds the costs of two live requests. Summary and optional
visual calls remain separate, with their existing per-call limits and timings.

**The decoder checks never wait on a model's reasoning.** Their one question is
whether the grammar binds the decode, so each is a one-field document sent under
two bounds the model file cannot lift. The reply is capped at
`PROBE_OUTPUT_TOKENS`, written after the file's own sampling because the file
declares a `max_tokens` thousands of tokens higher, and the last writer wins. A
run that thinks - a model that declares `thinking_close`, unless the digest's
`summarizer_reasoning` turns it off - is also sent a zero-token reasoning budget.
Left to reason, a thinking model spends its reply limit before the schema
applies, which on a 4 vCPU runner with no GPU is minutes of decode to answer a
one-field document. The budget is chosen over turning reasoning off because the
check should hold under the request shape a run sends - reasoning on, schema
attached, the runtime closing the reasoning - and reasoning off would prove the
grammar on a request no thinking entry ever sends. What it gives up is that a
thinking model reasoning in full is not exercised at start-up; the items
exercise it. If a runtime stops honouring the budget, the cap cuts the reply and
the check refuses within seconds rather than at the request timeout.

**The layer hands back the raw window and computes no margin.** It has no idea
what a verdict opening is, and it must not - one caller's answer is the emitted
token and another's is the distribution, so a single shared margin would be two
instruments in one column. Which decoded position the answer opens at is handed
in for the same reason: where a historical caller's answer starts is a fact
about its saved response, not about this layer.

Selected emission is a separate optional reading. `Completion.emitted_tokens`
retains native selected positions in order as frozen `EmittedToken` values:
nonnegative token ID, text and byte-range values. `top_logprobs` remains only
an alternatives window. Missing or malformed optional evidence does not fail
unrelated completion consumers; the judge decides whether that absence refuses
its reading. `raw_response` retains the exact response text for the lifetime of
the completion. Both fields default to null for existing callers.
There is no remaining evidence reader that combines two `Completion` values.
Judge-specific validity and reasons belong to
[the judge](../publishing/autotune-content-similarity.md), not this transport.

**The probability mode is sent rather than left to the build.** Whether the
numbers beside the word are the model's own or the distribution after the
grammar reshaped it decides whether renormalising them means anything.
It is measured rather than assumed: on
`b10444-5f754ea0e` the window is the model's own, the build honours a request
for 25 alternatives, and asking for the post-sampling numbers returns no window
at all. The current chat instrument retains the literal-word grammar only for
non-thinking entries. Thinking entries use a strict JSON schema because a
non-lazy raw grammar on b12359 masks the reasoning close. The first decoded
position of a thinking/schema reply is not comparable to the historical
literal-word opening. The response budget is unchanged. See
[which probabilities the server returns](../../reference/benchmarks/which-probabilities-the-server-returns.md).

### Independent summary products

The [summary generator](../../reference/summary-generator-api.md) reads the
same Python-exported selected request declaration and committed model-server origin.
Its request JSON stays open pass-through; application-owned messages and
decoding controls cannot be replaced by sampling entries. The API and
[full-analysis caller](../../reference/summary-generator-caller.md) share
chat request assembly, final-content reading and one bounded, nonredirecting
transport. The API's request carries its result contract as a strict
`response_format.json_schema`, so the decoder enforces its fields as it does for
the digest; the full-analysis caller still asks only for a JSON object and
validates afterwards. Each API call contains only its own complete system/user request.
The default or exact request override has a prompt digest; no classification
suffix enters this HTTP product. The production digest's call remains a separate flow.

## What the entry declares, and what refuses a declaration

Every value the entry carries about a file it names passes a closed grammar
before a program is handed it: the repository, the commit, the filename, the
digest, the alias, the quantisation, the declared size and any server flag. The
rules and the refusal's four parts are in
[ci-model-runtime.md](../../reference/ci-model-runtime.md#every-download-names-a-commit).

**An entry may declare more than one companion file, and the run fetches every
one of them.** The cache key is a digest over the whole declared set, so an
entry that gains a second companion gets a different entry rather than restoring
a complete-looking one with a file missing - which llama-server reports at load
rather than at fetch, on a different machine, hours later.

**What is refused is an entry declaring two companions to a surface that can
publish one.**

**This page describes the boundary rather than tracking work**, so it changes
when the shape changes. The model file and its settings are described in
[model-file.md](../../concepts/config/model-file.md).

## See also

- [prompt.md](prompt.md) - what the instructions say and why they are ordered that way.
- [throughput.md](throughput.md) - what a call costs, and where the time goes.
- [../contracts/schemas.md](../contracts/schemas.md) - how a persisted shape is declared, versioned and migrated.
- [../contracts/determinism.md](../contracts/determinism.md) - what the run stamp records, and what it cannot see.
- [../../concepts/config/model-file.md](../../concepts/config/model-file.md) - the runtime settings and turn markers declared for one set of weights.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - the instrument log.
- [../../reference/summary-generator-api.md](../../reference/summary-generator-api.md) - independent summary request and transport controls.
