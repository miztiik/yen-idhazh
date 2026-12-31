# The on-device encoder, and what its vectors promise

**Last Updated**: 2026-12-26

On-device search can rank stories only when the runner and the reader's tab
write comparable vectors. The day names its model and the browser refuses any
other. A manifest verifies the weights even when downloaded from a second
origin, and each text is encoded in isolation so its neighbours cannot change
the result. This page also describes the repair for wrong blocks. The control
that downloads the encoder is
[how-a-reader-finds-a-story.md](how-a-reader-finds-a-story.md).

Published story membership uses the [separate cluster API](../cluster-stories.md),
not the search vectors stored in `DigestEmbeddings`.

`backend/digest-publication/src/pack-digest-vectors.ts` holds how a vector is
stored as bytes and read back, and the width and dtype a payload names.
`encode-digest-search-vectors.ts` beside it calls the
[job-local search encoder](../text-encoder.md#the-search-encoder) for new
published vectors. The text and byte rules load no model, so the published
format does not depend on which runtime wrote the vectors.

`choose-searchable-text.ts`, beside them, holds which text of an item is
embedded and whether it is worth a vector. It prepares a fresh item's headline,
a period and a space, and its summary. It uses the validated
`assist.min_readable_letter_share` supplied by its caller. The share counts
Unicode 15 letters whose names start with `LATIN`, not all characters in the
Latin script. With no letters, a number gives a share of one and punctuation
alone gives zero. The helper also reports the item IDs it did not select.

The helper uses `@unicode/unicode-15.0.0` version 2.1.1 so its letter share does
not move with the JavaScript runtime's Unicode version. Its cost is about
1.32 MB installed on the build machine; it adds no published-site bytes. The
names data and two category regular expressions occupy about 125 KB of that
installation before loading.

## The archive names its encoder, and refuses vectors from any other

On-device search on `/archive/` embeds a query in the tab and dot-products it against vectors the runner committed. That only means anything if both sides used the same encoder, so the payload has always carried `embeddings.model_id`. Until 2026-08-26 nothing read it: the browser checked the width and the dtype and nothing else, so a day written by a different 384-wide int8 encoder passed and was ranked. The scores looked like scores.

Three rules hold it together now.

- **One identifier, and it is the runner's.** `embeddings.model_id` is a `Slug` in the payload contract - `^[a-z0-9]+(?:-[a-z0-9]+)*$` - so `all-minilm-l6-v2-quantized` is the only one of the two strings that can be written into a day at all. The browser used to hold the upstream repository's mixed-case `all-MiniLM-L6-v2` instead. That name could never have reached a payload, so reconciling to it would have meant widening a persisted contract to accommodate a spelling.
- **The identifier and the path are different constants.** One constant used to be both, which is why the path could not be versioned without changing what the guard compares. `frontend/src/lib/assist/encoder.ts` now holds the identifier, the version and the width; `backend/tests/test_pack_vectors.py` reads that file and fails when it disagrees with `backend/idhazh/pack_vectors.py` (the identifier and the width) or with `classification_encoding.asset_directory` in `config/idhazh.json` (the directory the search encoder loads the weights from). The publisher stamps `classification_encoding.model_id` from the same file, and no test compares it with the browser's copy.
- **The path carries the version, so different weights are a different URL.** `assist/models/<identifier>/<the date the weights were fetched>/`. A browser caches 36 MB on first search; without the date, a returning reader would answer new vectors with an old encoder and the only symptom would be worse ranking.

The cost is paid on the day the date moves: every returning searcher downloads the encoder again, in full. That is why it moves when the weights move and at no other time.

A reader whose days were written by another encoder gets one line where the offer was, and gets it **before** the download rather than after - there is nothing they can do about it, so there is nothing to prompt them about, and no reason to spend 36 MB of their connection first.

**From 2026-09-10 that guard compares two things that can really differ**, and until then it could not. The browser's encoder was the one this site published, so `model_id` could only ever match; it was a check written against a failure that had no way to happen. The second origin below is what gives it a job.

## The encoder has a second origin, and a manifest is what makes that safe

Our own origin is primary and the committed weights stay. A reader whose fetch of them fails - a dead cache, a partial deploy, a network that answers this site but not that file - used to get an archive with no search in it and one sentence saying the download did not finish. Since 2026-09-10 the browser tries again at Hugging Face.

**The ordering is the library's own resolution, not code of ours.** `transformers.env.allowRemoteModels` stays `false` and `allowLocalModels` stays `true`, so the first `pipeline` call can only read our copy. Nobody pays the second origin's extra 6.75 MB unless this site has already failed them, and there is no ordering code to get wrong. Only when that call, or the loader's own fetch of `tokenizer_config.json` before it, fails does [frontend/src/lib/assist/weights.ts](../../../frontend/src/lib/assist/weights.ts) run.

**The URL is the convenience; the manifest is the point.** `assist.model_digests` in `config/idhazh.json` holds the SHA-256 of all five encoder files. The browser hashes every arriving file and compares before a single byte reaches transformers.js. On any miss - a non-200, a truncation, a timeout or a wrong digest - the **whole set is discarded**, and the reader is told the download did not finish. Provenance is never mixed across files: five verified files or none, never four of ours and one of theirs. Without that, naming a second origin would be a permission for another party to put bytes into a reader's tab.

Four things make it check rather than look like it checks.

- **The manifest is baked into the bundle, not fetched.** `vite.config.ts` reads it from `config/` at build time into `__ENCODER_SOURCE__`. A manifest a page fetched could be answered by whoever answered the fetch, which is the thing it exists to guard against. It rides in the `/archive/` route's JavaScript rather than the prerendered document, so roughly 600 bytes of hex stay out of a page measured against a 6,400-byte ceiling.
- **The fetch is pinned to a 40-hex commit.** `assist.model_revision` is refused by the contract unless it is one, because a branch hands back whatever was uploaded last and would make every digest a coin flip. `ENCODER_VERSION` in `encoder.ts` is the browser's copy of it and `backend/tests/test_pack_vectors.py` fails when the two differ.
- **The manifest is checked against the committed weights on every build**, not on a reader's device. A manifest that drifted from the bytes would discard every set a browser fetched and leave no trace except readers with no search. The same test hashes the five files.
- **An incomplete block turns the leg off rather than half on.** `encoderSource` in [frontend/asset-base.js](../../../frontend/asset-base.js) answers the empty block unless a URL, a revision, a non-empty manifest and a deadline are all present, so a config edit cannot widen `connect-src` without also committing what the bytes must hash to.

**`connect-src` ships as `'self' https://huggingface.co https://us.aws.cdn.hf.co https://extensions.duckdb.org`.** The middle two are this page's, derived from `config/idhazh.json` by the same module the fetch reads, so the CSP half and the fetch half cannot disagree; the last is the query engine's add-on host, owned by [how-the-query-door-answers-a-panel.md](how-the-query-door-answers-a-panel.md). The CDN is listed because a browser checks a redirect target: measured 2026-09-09 from the live Pages origin, 15 reads of 15, the four small files answer on the base host and the 23 MB of weights answers 302 to that CDN. Listing the base host alone would pass the small files and block the model, which is the worst of both.

**A GitHub Release asset cannot serve this**, which is why the second origin is the hub rather than a copy we publish. Measured the same day: no `Access-Control-Allow-Origin` on any hop, 15 refusals in 15 attempts.

**The rejected encoder release and its tag are absent.** Keeping the tag would
keep its complete tree, including the corpus, reachable past scheduled history
pruning. The five release assets have no published copy; reconsidering that host
requires a fresh browser test. The probe reads the weights at `main`, not at a
tag, and the release target families are not part of the current design.

**What it costs a reader, said before they press the button.** The search panel's sentence names this site as the source, and adds one conditional clause: if this site cannot serve the files, the browser asks Hugging Face instead - about 43 MB rather than 36, because the hub does not compress the weights - and they would see the request. The unconditional half stays first and stays true either way: nothing a reader types leaves their browser. Almost nobody pays the conditional half, so it does not open the sentence; a reader deciding whether to start is still told before they start.

The service worker never touches any of it. It refuses an off-origin request before it looks at anything else, so the only copy of a fetched-elsewhere encoder is the one the loader put in the library's own `Cache` **after** hashing it. A worker that cached it would be a second copy nobody verified, keyed by a URL nobody checked.

## The runtime comes with the library, at build time

Search runs on Transformers.js 4 over ONNX Runtime's WebAssembly, on the reader's CPU, on one thread: it embeds one short question at a time. An [isolated page](../../concepts/ui-shell.md#installable-and-readable-with-no-network) could use more, so `loader.ts` pins the count. `frontend/scripts/stage-onnx-runtime.ts` copies the runtime's two files out of the `onnxruntime-web` the installed library depends on into `static/assist/wasm/`, before every build and `npm run dev`. Nothing is committed, so the runtime a reader gets is the one the library was built against.

**Search loads the plain WebAssembly build.** Left alone, Transformers.js 4 asks for the build that also carries WebGPU, 26.9 MB against 14.3 MB (6.7 against 3.7 MB gzipped), and search never asks for a GPU; both builds rank the 60 labelled queries identically. `loader.ts` names the two plain files in `wasmPaths`. A feature that runs a model on a GPU has to stage the other build beside it, and keeping Transformers.js 3 for search beside 4 would ship two runtimes.

**The panel's 36 MB counts the files' own bytes**, like its progress line: 22,972,370 of weights, 711,661 of tokenizer and 14,264,838 of runtime, in mebibytes. About 20 MB crosses the wire, because Pages compresses all three.

**The loader works around four behaviours of Transformers.js 4**, and `frontend/tests/search.spec.ts` fails if one comes back:

- It copies the runtime into Cache Storage and imports it from a `blob:` URL, which `script-src` refuses, so `useWasmCache` is off.
- It keeps the answer to its probe of `tokenizer_config.json` for the life of the page, failed or not, so one dropped request would leave every retry without a tokenizer. The loader puts that file in the library's cache first.
- Asked to report progress, it requests every file once more to learn its size, and downloads the weights twice. The loader counts the bytes in `env.fetch` instead.
- `model_max_length` is read-only. The loader sets the cap in the tokenizer's config.

## A vector is a function of its own text, and of nothing it travelled with

Naming the encoder is only half the promise. The other half is that the runner and the tab compute the same thing from the same words, and until 2026-08-26 they did not.

The committed encoder is **dynamically quantised** - 24 `DynamicQuantizeLinear` nodes feeding 36 `MatMulInteger`. A dynamic quantiser reads its activation scale off whatever tensor it is handed, so every sentence in a batch helps set the range the other fifteen are measured against, and so does every pad token. The runner used to embed sixteen items at a time padded to the longest of them; the browser embeds one query with no padding. Measured 2026-08-25 over 48 committed items, the two paths agreed byte for byte on **0 of 48**, and the cosine between them bottomed out at 0.9926. Two batches of sixteen that shared one sentence disagreed about that sentence by up to 1.46e-2 per component - far above anything int8 quantisation hides.

The search encoder and the browser each use one sequence per forward pass,
without padding. The digest passes `assist.max_tokens` as the cap. The search
encoder adds these controls ([its rules](../text-encoder.md#the-search-encoder)):

- **One intra-op thread, one inter-op thread, sequential execution, the CPU provider named, the graph level `all`.** The session used to be built with no options, so the thread count came from the host's core count and float addition is not associative.
- **The vectors do not depend on a pin; the arithmetic is measured.** The service installs from its lockfile like every other Bun package here, but a kernel rewrite in a release can move the bytes without moving any API a test watches, and a pin would not stop the bytes moving with the host anyway: see the design rationale below. [The standing reading](../../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md) compares a re-encode with the committed bytes and the reader's token ids, and is re-run when `services/text-encoder/bun.lock` changes.
- **The loader reads the ids the browser reads, except at the cap.** A text past the cap is cut at the cap and keeps its closing separator, which the browser's library drops there. Nothing is padded, and the Arabic and Kannada punctuation marks keep the ids the browser produces; the search encoder's own tests hold those ids. Vectors written before this stayed as written: nothing recomputed them.

The cost of one sequence per forward pass without padding, measured on the encoder that wrote the first days, was about 14 percent of the encode stage - 121 ms an item before, 138 ms after, over 48 real items on a loaded developer machine - which is under a minute for every item ever published.

A vector that predates this rule cannot be told apart from one that follows it, because `DigestEmbeddings` records the model, the width and the dtype and not the arithmetic.

## The committed days were part empty, and part written by a retired arithmetic

The day builder used to replace a day's embeddings block instead of merging it, so a day that ran five times kept the last run's vectors alone. It merges now. Nothing revisits a closed day, though - a scheduled run only ever appends to the current one - so the days already committed stayed wrong until something went back for them. On 2026-08-26 the five closed days held 439 vectors for the 1,614 items that had earned one. The [manual vector backfill](../../reference/github-actions.md#vector-backfill) repairs named days using the native vector writer and search encoder.

**A named repair replaces a wrong day's block rather than topping it up.**
That rule comes from the earlier repair: re-encoding the 439 vectors those
days carried reproduced them at a median cosine of 0.9936 rather than 1.0
and moved the top-10 neighbours of 413. Those vectors predated the fix for
padding and batching. A complete block is left untouched, even if its writer
has since changed.

After the repair, a re-encode of a repaired day reproduces it byte for byte: cosine 1.000000 over 180 sampled vectors, zero rank movement, maximum byte delta 0.

**An item that earns no vector gets none, and loses the one it had.** The count to hold a day against is the items above `assist.min_readable_letter_share`, not `len(items)`: a headline in a script the encoder's vocabulary does not carry gets a well-formed vector about its characters rather than its story, which no query a reader types will ever retrieve. Two items on the closed days are in that state, and neither had a vector to lose.

**The current UTC day is excluded and always will be.** A day payload is one JSON file with no union merge, and the scheduled pipeline appends to the live day several times an hour. Two producers writing it do not interleave - one wins whole and the other one's run is gone.

**Two days are still short of that promise, and nothing can see it.** 2026-08-21 and 2026-08-22 already carried a vector for every item they earned, so the repair skipped them - which is what makes the command safe to dispatch twice. Their 14 vectors are still the retired arithmetic. `DigestEmbeddings` records the model, the width and the dtype, and nothing records which encoder path wrote a vector, so no detector can tell a stale block from a current one when the counts agree. Fixing that means a field on a persisted contract, which is a `CLAUDE.md` section 6 Level 5 change and belongs to whoever signs it.

## Design rationale

The TypeScript writer starts with the first new fragment it assembles; it does
not wait for a UTC day boundary. The model ID, width, int8 format and scale are
unchanged. There is no archive migration: legacy vectors stay encoded as
written, so the transition day can carry both runtimes' bytes in one block.
The [comparison against committed vectors](../../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md)
measures that mixed corpus rather than requiring a rewrite. Delivery retries and
recovery with a retained fragment reuse its bytes rather than choosing a writer again.
The first run on a commit that holds the TypeScript writer started at 11:17 UTC on
2026-12-19: every vector in an earlier day, and in that day's two earlier runs, was
written by the encoder it replaced. No field of the payload says which writer wrote a
vector, so that instant is the only record of it; a field that recorded it, or a
re-encode of the archive to one arithmetic, is the Level 5 change described above.

**Parity is measured and not pinned, because host variation already exists in
production.** An exactly pinned runtime and a tokenizer range did not make a
re-encode land on the committed bytes: the day the first reading used was written
on CPUs of five models, and a fresh
re-encode on one machine differs from it on 3.3 to 5.6 percent of bytes,
because an int8 kernel rounds by instruction set. A pin removes one cause of
movement, the release, and leaves the other, so the encoder preset states the
oldest runtime versions it accepts rather than one release. The service's
lockfile still fixes
its release for an ordinary install, but nothing reads the lock as a promise
about the bytes, and a measured reading costs less than a promise the project
cannot keep. When `services/text-encoder/bun.lock`
changes, [the standing reading](../../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md)
re-encodes a named day, compares it with the committed bytes against the floor the
first reading recorded, and compares the token ids with the reader's tokenizer. A
figure wider than the floor is a finding for a person and fails nothing, because
no check can say which arithmetic a published day should have had.

No pin, ceiling or hash lock guards the vector bytes, and no second encoder is
kept as an offline fallback. A step that cannot reach the search encoder drops
its output and a backfill repairs it later.

**The browser runs the model at graph level `basic`, not the runner's `all`.** At
`basic`, ONNX Runtime 1.22 and 1.31 give the same bits for all 60 labelled queries.
At the default level newer releases also fold each bias into the quantised matrix
product, which moves a query's vector (lowest cosine 0.9934 between 1.22 and 1.31),
and the browser's results then agree with a ranking by the runner's own vectors on
47 of those queries against 52 at `basic`. `basic` costs 0.4 ms a query, 6.5 against
6.1 ms median on a 4-vCPU AMD EPYC 9V74 runner, and nothing on a query at the token
cap. `ENCODER_GRAPH_LEVEL` in `encoder.ts` names it, for the loader and for a script
that embeds a query the way a tab does.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| Reconciling the encoder identifier to the upstream `all-MiniLM-L6-v2` | `embeddings.model_id` is a slug, so that spelling can never be written into a payload. Adopting it means widening a persisted contract to fit a capital letter, and re-stamping five committed days to buy nothing. | Fowler, Andre |
| A config knob for the browser's copy of the encoder identifier or its version | The guard compares a payload against this string. A knob is a way to turn the guard off by accident. | Andre |
| Telling the reader their vectors are stale and offering to update | There is no update for them to take - the encoder is whatever this build committed. A prompt with no action behind it is a notification asking for thanks. | Jony, Reader |
| Padding every sequence to the token cap so batch composition stops mattering | It was the first proposal and the measurement refused it. Fixed padding removes the *shape* a batch imposes, not the *scale* it sets: pad-to-cap against no padding still moved a component by 1.56e-2, and padding also moves the runner further from a browser that pads nothing. | Carmack, Guardrail #10 |
| Pinning the engine and the tokenizer so a re-encode lands on the committed bytes | It cannot: host variation already exists in production, and a pin or a lock removes only the release as a cause. A measured reading costs less than a promise about the bytes that the project cannot keep. | Andre, Carmack |
| Keeping a second encoder as an offline fallback | A second implementation of the same arithmetic, with both libraries installed on every job to keep it alive. A dropped step already degrades to no vector and a backfill repairs it. | Fowler |
| Serving the second copy of the weights from a GitHub Release asset | No `Access-Control-Allow-Origin` on any hop, 15 refusals in 15 attempts, measured 2026-09-09. A browser cannot read it at all. | Carmack |

## See also

- [frontend.md](frontend.md) - what a build writes and what a browser fetches, and where the rest of the reader's surface is written up.
- [how-a-reader-finds-a-story.md](how-a-reader-finds-a-story.md) - the search control that downloads this encoder, and the scope it reads.
- [../../concepts/search-quality.md](../../concepts/search-quality.md) - what the ranking these vectors feed is measured against.
- [../../concepts/config/appearance.md](../../concepts/config/appearance.md) - the `assist` knobs: the token cap, the second origin, the digests and the deadline.
- [../../reference/github-actions.md](../../reference/github-actions.md#vector-backfill) - how the repair above is dispatched.
- [../contracts/schemas.md](../contracts/schemas.md) - `DigestEmbeddings`, and what a day records about its vectors.
