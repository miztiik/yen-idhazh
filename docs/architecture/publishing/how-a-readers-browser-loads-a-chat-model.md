# Which model answers on a reader's device

**Last Updated**: 2027-01-01

Which model writes an answer about the digest in this reader's browser, and what
happens when it cannot load or answer? A worker loads the reader's choice, or
else the first step of a ladder the device can run, and steps down when one
fails. The [chat page](how-a-reader-asks-the-digest.md#the-chat-page) is its
caller.

The code is in [`packages/curious-chat`](../../../packages/curious-chat) and
[`frontend/src/lib/chat/`](../../../frontend/src/lib/chat). The settings are in
[`config/curious-chat/`](../../../config/curious-chat): the model lists in
[`model-strategy.json`](../../../config/curious-chat/model-strategy.json) and
the rest in `settings.json`. The model files are the shared ONNX builds under
[`config/models/onnx/`](../../../config/models/onnx).

## The models

`model-strategy.json` names model files in two lists. **`automatic`** is the
ladder Automatic walks, in order, stepping down when a load or an answer fails.
**`also_offered`** are models a reader can choose that Automatic never loads.
Each file under `config/models/onnx/` describes one build of one model, as
[`onnx-model.schema.ts`](../../../packages/common-contracts/src/schemas/config-files/onnx-model.schema.ts)
declares it: the repository, the weight format, the device, whether phones get
it, the download size, the licence and, for a GPU, the largest buffer it binds.
Six optional fields tune how it writes and what the picker says:

- `chat_template_kwargs` are switches the model's chat template reads.
- `system_suffix` is added at the end of every system message. SmolLM3's
  template closes the system turn only when the message carries its
  `/system_override` switch.
- `reasoning` marks a model that can [reason before it answers](#answering-and-stopping):
  the text it writes before and after its reasoning (`open`, `close`), and the
  `tokens` added to its answer limit for it. The answer limit and `tokens` must
  leave room in every device's `context_tokens` for the prompt.
- `repetition_penalty`, above 1, makes every token already in the prompt or the
  answer less likely, story words and citation marks included. Without it, the
  model repository's own default applies.
- `note` is a measured weakness the picker shows under the model.
- A phone or tablet is offered only the builds whose `on_phones` is true.
- A device skips a GPU build when it has no WebGPU, binds less than
  `gpu_block_bytes` in one buffer, or lacks 16-bit floats (`shader-f16`) for a
  format ending in `f16`.
- The device probe and ONNX Runtime leave adapter selection to the browser.
  Windows ignores a `powerPreference` request and reports it for every call;
  omitting the preference keeps the probe and runtime on the same limits
  without the warning.
- Builds of one model share its `name`, and readers see the name, never the id.
- Keep a CPU build in `automatic`, so every device has a model.
- When no build loads, the page says that no model can run on this device.

### Adding, removing or swapping a model

1. To add one, write `config/models/onnx/<id>.json` and name `<id>` in one of the two lists.
2. To remove one, take its id out of the list. The file can stay.
3. To change what Automatic uses, reorder or edit `automatic`.

No code changes. A config check refuses a strategy whose files do not make a
ladder, and the [case set](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
scores whatever the strategy names, when someone runs it. A model needs an ONNX
build the library loads as a text model and that runs in a browser; only a
browser shows the second.

Today's builds: Automatic loads Qwen3.8 2B, which scores highest on the case set,
where the GPU can run it; its ONNX build is another publisher's conversion.
Gemma 4's per-layer table is one block of over 1 GB, and the browser's CPU engine
cannot read its lookup tables, so it needs a GPU that binds it whole. The CPU
engine reads Gemma 3's 4-bit build but writes about 0.2 tokens a second with it,
and cannot read its 8-bit block tables, so the CPU build takes `int8`. Qwen3.8
2B's 4-bit build answers on that engine too, at about 0.1 tokens a second, 14
minutes an answer, so a processor keeps Gemma 3 1B. Gemma 4
E2B and Qwen3.8 2B reason before they answer. Gemma 4 E2B and LFM3 1.7B are
choices only; LFM3 1.7B's model file turns its reasoning off.
[Their figures](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md#current-figures)
are with the others.
SmolLM3 3B, SmolLM2 1.7B and SmolLM2 360M are choices too. SmolLM2 360M is the
smallest download and the only one of the three with a build for devices with no
GPU. Each shows its measured weakness in the picker. Every browser build is
marked for phones.

## Choosing a model

Automatic, the default, takes `automatic` in order. A reader can instead choose
any model the device can run, and the builds of one model are one choice.

- The choice is kept in local storage, as
  [`keep-model-choice.ts`](../../../packages/curious-chat/src/keep-model-choice.ts)
  declares it, and read again on the next visit. A model this device cannot run
  means Automatic, and the record stays.
- A change applies to the next question. One model is held at a time, so the
  previous one is closed before the next loads. Choosing a model again gives a
  build that failed this visit another try.
- The picker lists each model with what a first answer downloads, or
  "Downloaded", and its licence. A device with one model gets no list, only that
  model's size and licence before it is downloaded.

## Loading a step

Each step has a download size and a licence, and a download starts only when the
reader sends a question while the page names that size. With
`browser.retry_next_model`, as shipped, a step that fails to load or to answer
then hands the same question to the next one by itself, downloading it if it
must, and a note says which model took over. The next one is the chosen model's
other build, then Automatic's. Without it, a note says what sending again tries -
the next model, the same model on the processor, or, for a chosen model with no
build left, the same model again. Stopping a download ends its worker, is not
counted against the step and starts nothing else.

1. The page marks the step in local storage, and holds a Web Lock named for it.
2. A fresh module worker loads the tokenizer and the text-only model class with
   Transformers.js, so no vision or audio weights download. A chat template kept
   in its own file, as Gemma 4's is, is fetched from the model repository.
3. A GPU step then answers one short prompt, which compiles most of its GPU
   programs before the reader's first question.
4. A step that fails ends its worker. ONNX Runtime cannot move to another device
   after one fails, so the next step gets a new worker.

### A tab that dies

A device that runs out of memory can close the tab without an error, while a
model loads or while it answers, so the page marks the step for both. A mark
still there on the next visit counts the step as failed (`tab_died`) until
another model takes its step id, or the reader asks to try it again. The picker
says so, and a chosen model whose builds all closed the tab gives way to
Automatic with a note. Trying again forgets the marks and keeps the
conversation. Closing or leaving the page clears the mark, a hidden tab carries
none, since a phone closes background tabs to free memory, and a mark another
tab holds the lock for is left alone.

## The helper models

Two small models sit beside the chat model, named under `helpers` in
`model-strategy.json` with their weight format, the most tokens of one pair they
read (`max_tokens`), download size and licence:

| Helper | Model | Download | What it does |
| --- | --- | --- | --- |
| `reranker` | MiniLM L6 cross-encoder | 24 MB | [Ranks candidate stories](how-a-digest-answer-is-written-and-checked.md#rerank) |
| `verifier` | DeBERTa v3 extra small, trained for inference | 96 MB | [Scores each shown answer against its stories](how-a-digest-answer-is-written-and-checked.md#check) |

They run on the CPU (WASM) in a worker of their own, load once a visit before
the first answer, and are kept in the same browser cache as the chat model. The
picker's download size includes them until this browser holds them. Their
download line shows only once bytes arrive, so a visit that reads them from the
cache shows the loading words instead. The page reads the verifier's label order
from its model file. When they cannot load, the answer is written from the
stories in retrieval order and is not scored, and the next question tries
again.

## Processor threads

On an [isolated page](../../concepts/ui-shell.md#installable-and-readable-with-no-network),
the helper models and a CPU step start half as many threads as the browser
reports cores, up to `browser.threads.max`. A GPU step stays on one, and so does
the [search encoder](the-on-device-encoder-and-its-vectors.md#the-runtime-comes-with-the-library-at-build-time).
A page that is not isolated, such as a first visit, uses one.

A start on more than one thread has `browser.threads.start_timeout_ms`; the
runtime file is read first, so a slow connection does not count against it. If
the runtime does not start, a new worker starts it on one thread, and when that
works the browser [keeps to one](../../../packages/curious-chat/src/keep-thread-failure.ts)
until its user agent changes. The [export](#what-is-recorded) names the threads
each answer's model and helpers ran on.
[What more threads gave on a runner](../../reference/benchmarks/what-a-browser-takes-to-run-the-chat-models.md#more-processor-threads).

## Where the files come from

| Files | From | Kept in |
| --- | --- | --- |
| Model config, tokenizer, chat template and weights | `browser.model_host`, which redirects large files to `browser.model_cdn_origins` | The browser's Cache Storage, under the library's `transformers-cache` |
| ONNX Runtime for a GPU step (the WebGPU build) | This site, bundled with the worker | The browser's HTTP cache |
| ONNX Runtime for the CPU step (the plain build) | This site, the files archive search uses | The browser's HTTP cache |

A browser reads a model it kept without asking the host again. The export names
the model commit the files came from, read from the `x-repo-commit` header the
host sends on the small files it serves itself; nothing is pinned.

## Answering and stopping

The page talks to the worker as `runChatTurn` needs: it answers messages and
counts their tokens, one request at a time. Words reach the page as the model
writes them, and the page shows them as they arrive.

With `browser.think` on, a model with `reasoning` set reasons before it answers.
Its template's `enable_thinking` is set on each call: the answer reasons, and so
does the planning call when `intent.think` is on. The page shows the reasoning
as its own step, takes only what follows it as the answer, and the export keeps
both. An answer that comes out empty, as when the reasoning used every token, is
asked for again without reasoning. The token counts include the reasoning.

The markers around the reasoning are the model file's `open` and `close`, or
`<think>` tags when it names none. Gemma 4's are special tokens, so special
tokens are decoded and every one the markers do not use is dropped.

A small model can loop, writing one sentence until its limit. A reply that
repeats a finished sentence stops there, and the repeat is dropped.

A stop given while the question is planned, searched or ranked ends the turn with
no answer (outcome `stopped`); ranking checks it between batches of stories. A
stop given during an answer ends it with the words written so far:

- On a GPU step the worker hears the stop between tokens, and the answer ends
  after the token being written.
- The CPU engine writes without reading messages, so the page ends the worker.
  The next question loads the step again first, from the browser's cache (a
  browser that could not keep the files downloads them again), and the stopped
  answer carries no prompt or timings.

## What is recorded

The chat page saves a [chat export](../../../packages/curious-chat/src/declare-chat-export.ts)
when the reader asks for one: the app build and the commit it came from, the model
held, the device and its GPU, every load attempt, and each question with its
stories, prompt, answer, the model that wrote it, memory answer, flags, timings,
the reader's verdict and a trace of each stage - the query with its intent and
searches, every candidate with its scores, a first answer that showed nothing,
each sentence's verdict, stage times, where retrieval, the check and any wait went,
how long the page was hidden, helper models and the turn's measures. Every call to the chat model keeps its
timings, with the gaps between the tokens it wrote. The
[events](../../../packages/curious-chat/src/declare-chat-events.ts) for the same
facts are CloudEvents written to the browser console. Neither is sent anywhere.

## Limits

- A load that hangs stays on screen; only a start on more than one thread has a
  time limit.
- The CPU step answers slowly. [The readings](../../reference/benchmarks/what-a-browser-takes-to-run-the-chat-models.md)
  give load and first-word times for the devices measured; other devices are
  not measured.

## Design rationale

### Weights come from the model host

GitHub refuses a file over 100 MB, so no chat model can be committed beside the
site. The weights come from `browser.model_host` into the reader's own browser,
after the page names their size and the reader sends a question; only a model
that [replaces a failed one](#loading-a-step) downloads unasked. The digest stays
static files, and no server runs.

### Phones try the same models

A phone is not judged by its class: the GPU's limits already leave out a model it
cannot hold, a model that fails hands the question to the next, and a model that
closes the tab is remembered. So every browser build is marked for phones, and
Automatic tries Qwen3.8 2B there first. The cost is that a phone which cannot run
it downloads 1.4 GB it cannot use, then Gemma 3 1B.

### The worker keeps the page's Content-Security-Policy

A dedicated worker started from its script's own address takes its policy from
that script's response headers, and GitHub Pages sends none, so the page's
`connect-src` would not bound the worker that downloads the models. The worker is
therefore started from a `blob:` URL that imports the script, and a `blob:`
worker keeps the page's policy.

### The policy sees no eval attempt

Zod compiles its checks with `eval` where it may, and finds out by trying. The
policy refuses, and a browser reports even the caught attempt as a security
error. The page and the voice worker turn zod's compiling off before any schema
is built; under this policy the checks ran uncompiled already, so nothing got
slower.

### Download hosts are listed by name

The model host publishes the names of its CDN edges. The ones on the storage
that serves these repositories are listed, without a wildcard; a reader sent to
a name that is not listed sees the step fail, and the fix is a config edit.

### The encoder stays on the page's thread

Archive search embeds a question on the page's thread with the plain runtime,
and the chat worker holds only the chat model. Moving the encoder into the
worker would load it with the WebGPU build and throw it away with every failed
step. The cost is two runtimes in memory once a reader uses both.

### The CPU step takes the smaller runtime

The WebGPU build is nearly twice the size of the plain one, and a reader who has
searched the archive already holds the plain one.

### A stopped CPU step is loaded again

A CPU answer runs in the worker without yielding, so a message sent to it waits
until the answer ends. Ending the worker stops it at once; the cost is one more
load from the cache. A shared-memory flag would save that load, but works only on
an [isolated page](../../concepts/ui-shell.md#installable-and-readable-with-no-network),
so it would be a second way to stop beside this one.

### One library runs both models

Transformers.js runs search and chat, on the GPU or the CPU. LiteRT-LM was an
early preview with open browser defects and would be a second runtime. Chrome's
built-in model runs in Chrome alone, needs 22 GB of free disk, and CI cannot
grade it.

## See also

- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which stories an answer reads.
- [How Kurious is put together](how-curious-chat-is-put-together.md) - the parts and where they run.
- [The on-device encoder and its vectors](the-on-device-encoder-and-its-vectors.md) - search's model and runtime.
- [What a browser takes to run the chat models](../../reference/benchmarks/what-a-browser-takes-to-run-the-chat-models.md) - load and speed readings.
