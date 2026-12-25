# What the TypeScript encoder changes in the vectors

**Last Updated**: 2026-12-25

Does the search encoder still write the vectors the committed days hold, and does it still read the
tokens the reader's tab reads? This page is the standing check on that arithmetic, and the record of
its latest reading.

**The standing reading replaces a pin.** The Python encoder ran under an exactly pinned
`onnxruntime`, and the pin did not keep the committed bytes reproducible: they move with the host
(the floor, below). The service installs from its lockfile, but nothing reads the lock as a promise
about the bytes. When `services/text-encoder/bun.lock` changes, re-run the reading by the recipe
below and set it against the floor. A figure wider than the floor is a finding for a person and
fails nothing.

**The latest reading, over 20Dec's vectors under Bun 1.5.0, reads the reader's token ids and finds
the labelled answers, and sits just outside the floor.** 5.73% of bytes differ from the committed
vectors (floor 5.64%) and the lowest cosine is 0.9943 (floor 0.9949). A paired run on one runner
gave identical vectors under Bun 1.3.13 and 1.5.0, so the excess is not the runtime. Python's
encoder is deleted, so only the statistics that need no second arithmetic are read.

## The statistics

Bars are the floor and estimates, not tests: each is a flag of the instrument with the value below
as its default, printed beside each verdict. The instrument's own check is that it reproduces
itself.

| Id | Statistic | Bar in the first reading | Bar now |
| --- | --- | --- | --- |
| P1 | Token ids over every named text: the service's, the reader's tokenizer under Node and under Bun, and Python's in the first reading | Zero service-against-Python misses, and the service no further from the reader than Python is | No difference from the reader other than the closing separator it drops at the cap |
| P2 | The named day's vectors: the service against the committed bytes (C). The first reading also read Python against C, the floor, and the service against Python | Service-against-Python no worse than Python-against-C; if that pair is byte-clean, at most one int8 step (1/127) on at most 1% of vectors | No wider than the floor below: at most 5.64% of bytes differing, 2 steps and a lowest cosine of 0.9949 |
| P3 | Labelled answers found at the slot count over the committed corpus, the service-made corpus and two corpora whose days alternate between them | The service-made corpus finds at most 2 fewer answers than the Python-made one (2 of 297, about 0.01 of the answers), and each mix no fewer than the lower of the two | The same bar, against the committed corpus |
| P4 | Label decisions (section, lenses, events, entities) over the dev split, each arm encoding its own targets, with production's decision code; one article and group is one decision, so 312 articles give 1,248 | At most 1% flipped: 12 of 1,248 | Not read again: it needs a second arithmetic |
| P5 | The share of texts cut at each cap from 128 to 512 and the tokens each cut drops, from one untruncated pass | None | None; the lengths now come from the reader's library under Node |
| P6 | The service at the engine's basic graph level against Python at basic, and P3 and P4 for the basic-level corpus, with the time the day's texts take at each level | None; it priced re-encoding at the basic level | Not read again |
| P7 | Coherence of the day's published summaries, per item: the committed eval value, a Python re-encode and the service | The largest per-item service-against-Python gap no wider than the largest Python-against-C gap | Historical; no longer runnable: the digest no longer writes a coherence column, and Python's encoder is deleted |

## The floor

A fresh re-encode does not reproduce the committed bytes, and how far it falls short depends on the
runner's CPU. The first reading measured it with Python's encoder, the code that wrote the committed
vectors, over the 18Dec day's 397 vectors on two hosted runners. **Every later reading keeps these
figures; a figure wider than them is a finding handed to a person and fails nothing.**

| Python against the committed bytes | Intel runner | AMD runner |
| --- | --- | --- |
| Vectors byte-identical | 306 of 397 (77.1%) | 245 of 397 (61.7%) |
| Bytes that differ | 3.31% | 5.64% |
| Vectors differing by more than one step | 5 | 13 |
| Worst byte difference, worst cosine | 2 steps, 0.9953 | 2 steps, 0.9949 |
| Top-10 neighbour lists equal | 232 of 397 | 160 of 397 |
| Coherence, largest per-item gap | 0.0040 | 0.0085 |

The instrument's defaults are the AMD column's bytes, steps and cosine, the wider of the two; read
the column for the CPU a reading names. The service's distance from Python did not move with the
CPU: 30.15% of bytes on the Intel runner and 30.21% on the AMD runner. The floor moves by 2.3 points
of bytes, so the code difference is the larger and the steadier of the two.

## Re-running it

Run it when `services/text-encoder/bun.lock` changes, on a measurement branch cut from the one that
changes it, so the service under test is the new lock. Name a closed UTC day all of whose runs wrote
through the service and ended before the change: its committed bytes are what the old lock wrote, so
the service under the new lock is read against them. A day Python wrote cannot tell a lock change
from the move itself, because the service differs from it on 30% of bytes whatever the lock. The
first standing reading takes the first closed UTC day all of whose runs started after the service
began writing published vectors; it replaces the readings below, and the floor stays.

From the repository root, with Python's `[dev]` install (the instrument needs numpy, which the extra
brings through scikit-learn), Bun, Node, the frontend's `npm ci` and the text-encoder package's
frozen install, as one command line:

```text
bun run services/text-encoder/src/run-search-encoder-task.ts -- -- python backend/utilities/measure_encoder_parity.py --day <closed UTC day> --out reading.json
```

The wrapper's arguments come first and then the command it wraps; `bun run` needs its own delimiter
before them, hence the two. The reading is a JSON file of counts, keys and numbers; no text of an
article, summary or query is written. The printed table lists the rows that did not hold first. The
instrument exits 0 when a reading was written, whatever it says, and 2 when it could not reproduce
itself: the service encodes the day's texts again, reversed and in other groups, and an encoder that
lets a text's vector depend on its neighbours is caught there.

`--statistic` narrows a run to the named rows (`p1`, `p2`, `p3`, `p5`); the named inputs are the
same either way. The bars are flags - `--floor-differing-byte-share`, `--floor-worst-byte-delta`,
`--floor-worst-cosine`, `--id-misses-allowed` and `--answers-lost-allowed` - with the values in the
statistics table as defaults. Run alone on the machine, with nothing else on it: a neighbour moves
every figure.

**On a runner.** The first reading ran as one `ubuntu-latest` job on a branch named
`measure-encoder-parity-<closed UTC day>` that was never merged, so no measurement data entered the
repository: check out the tree with `corpus/reference-dataset-1/` added to the sparse checkout,
install the text-encoder package with its frozen lockfile, `npm ci` in `frontend` and
`pip install -e ".[dev]"`, run the command above and keep the reading as a run artifact. Which CPU
the job lands on is GitHub's choice, so read `conditions` in the reading and compare it with the
floor's column for that CPU.

**After the reading.** Replace the readings on this page with it, and keep the floor, the conditions
the reading names (image, CPU, versions) and its verdicts.

## The standing reading

### Conditions

| | |
| --- | --- |
| Taken | 25Dec, about 14:00 UTC |
| Named day | 20Dec: 6 runs, 510 items, every one earning a vector and carrying a committed one |
| Machine | GitHub-hosted `ubuntu-latest`, image `ubuntu26` 20261214.36.1, 4 vCPUs, one job alone |
| CPU | AMD EPYC 7763 (AVX2) |
| Service | Bun 1.5.0, onnxruntime-node 1.30.0, transformers.js 4.3.2, graph level `all`, weights `afdb6f1a...` |
| Reader's tokenizer | Node 22.24.0 and Bun 1.5.0, transformers.js 3.8.1 |
| Instrument | `backend/utilities/measure_encoder_parity.py`, wrapped by `services/text-encoder/src/run-search-encoder-task.ts` so the arm that is measured is the route production uses |
| Reader's ids | `frontend/scripts/tokenize-like-the-reader.mjs`, the frontend's installed library under Node and under Bun |
| Service's ids | `services/text-encoder/scripts/read-search-token-ids.ts`, the loader the route calls |

The committed vectors record neither the CPU nor the kernels that wrote them, and a day's runs run
on GitHub-hosted runners, whose CPUs vary. So every reading carries its own machine. A reading is a
claim about that machine: it cannot settle another CPU class, the browser's WebAssembly kernels or
a later engine release.

### Inputs

Each is named, and none is found by listing a directory:

| Input | What | Size |
| --- | --- | --- |
| The named day | 20Dec, the first closed UTC day all of whose runs started after the service began writing published vectors | 510 items |
| Labelled queries | `tests/fixtures/search/retrieval-queries.json` and the six days it names | 60 queries, 297 labelled answers, 2,237 items on 6 days (2,235 earn a vector) |
| Dev split | `corpus/reference-dataset-1/splits/dev.txt` and the articles it names, headline then body; the labels and the test split are never read | 312 articles |
| Boundary strings | Two strings whose ids the browser fixed at a punctuation boundary | 2 |

### Readings

A reading holds counts, ids and numbers, never an article's text.

| Id | Reading | Baseline beside it | Verdict |
| --- | --- | --- | --- |
| P1 | The service's ids differ from the reader's on 492 of 3,118 texts, all by the closing separator at the cap: the day 181 of 510, the dev split 299 of 312, the six days 12 of 2,234. Node and Bun agree on every text | Bar: no difference beyond that separator | Holds |
| P2 | 306 of 510 vectors are byte-identical (60.0%); 5.73% of bytes differ, by at most 2 steps (15 vectors past one step); lowest cosine 0.9943. Diagnostic: 193 top-10 neighbour lists are equal, mean overlap 0.979 | The floor, above: 5.64% of bytes, 2 steps, cosine 0.9949 | **Failed**: 0.09 points more bytes and a cosine 0.0006 below the floor |
| P3 | Of 297 labelled answers the service-made corpus finds 199 and the committed corpus 196; the mixes find 197 and 199. Nine answers moved (6 gained, 3 lost), each within 0.015 of the last result slot | Bar: at most 2 fewer than the committed corpus, and each mix no fewer than the lower of the two | Holds |

The instrument reproduced itself: the service encoded 520 of 520 texts again, reversed and in other
groups, and read the same vectors.

**The P2 excess is not from the runtime.** A paired run on one runner (AMD EPYC 9V74) encoded the
same 1,313 texts, the items of 20Dec and 24Dec and eight Unicode edge cases, under Bun 1.3.13 and
under Bun 1.5.0. Every token and every vector was identical, for this encoder and for the FP32 text
encoder.

## What each cap drops

The share of texts whose length with both special tokens is past the cap, from the reader's library
under Node with a cap no text reaches (`--statistic p5`):

| Cap | 128 | 160 | 192 | 224 | 256 | 320 | 384 | 448 | 512 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Named day (510) | 79.8% | 74.7% | 67.3% | 55.3% | 35.5% | 11.0% | 2.9% | 0.8% | 0.2% |
| Six days (2,234) | 72.5% | 42.1% | 15.4% | 3.4% | 0.5% | 0.0% | 0.0% | 0.0% | 0.0% |
| Dev split (312) | 100.0% | 100.0% | 99.4% | 97.4% | 95.8% | 92.3% | 87.8% | 81.1% | 75.3% |

At the committed cap of 256 a cut text loses a median of 46 tokens (95th percentile 148) on the
named day, 733 (4,948) on the dev split and 13 (24) on the six days.

## What this cannot settle

- **Other CPU classes.** The floor was read on AVX-512 with VNNI and on AVX2; this reading ran on
  AVX2 alone. A third class, or a new runner image, may move it.
- **The browser's own kernels.** The reader's tab runs WebAssembly; this compares the library's
  token ids and not its arithmetic.
- **A later engine release.** The figure is for the versions in the conditions; a lock change is a
  reason to re-run, which is the recipe above.
- **Recall as a quality figure.** The labels were pooled from an index that saw part of the corpus,
  so the count of answers found is a lower bound.
- **Other days.** One day of 510 items was read. The shares are the figures to compare.

## Design rationale

**The standing reading compares the service with the committed bytes and the reader's tokenizer,
and with no other arithmetic.** Python's encoder is deleted, so the statistics that needed it -
label decisions, the coherence column and the engine's basic graph level - were read once, for the
move, and are not read again. The cap table stays because the reader's library gives the same
lengths as the Python pass that made it.

**The named day is one the service wrote.** On such a day the committed bytes are the service's own,
written on the hosts production rotates through, so a re-encode under a changed lock moves them by
the host's share (the floor) plus whatever the lock adds. On a day Python wrote, the service differs
by the code difference whatever the lock, which would hide a lock's effect inside the move.

**The service's token ids come from its loader, not from the route.** The route answers a count
for each text and never ids. A statistic that compares the ids a process reads with the reader's
has to ask the loader the route calls, and the script that does so reports the identity it loaded;
the instrument refuses ids from a process whose identity is not the running one's.

**The reader's library cuts a long text at the cap without the closing separator.** The tab's
library slices to the cap and keeps no `[SEP]`; the service restores it, as every committed
vector's tokens end with it. The service therefore differs from the reader on every text that reaches
the cap, in the same way, and the instrument sorts that difference from any other. The browser
embeds a short query, which seldom reaches the cap, so the difference reaches a reader only on the
rare query that does.

**The floor is not byte-clean, so the bar is the floor and not zero.** A fresh Python re-encode
matched the committed bytes on 306 of 397 vectors on one runner and 245 on the other: the day's
vectors came from several jobs on different CPUs, and an int8 kernel rounds by instruction set. A
bar of "byte-identical" would fail the code that wrote the bytes, so the service is held to the
floor, recorded once, and not to a figure no host can meet.

**Historical P7 compared each coherence value only with the words it scored.** An eval row carried
the digest of the words it was computed on, so a published summary was joined to the row whose
digest equals its own, the latest where several do. A row scored on other words was set aside and
counted: a changed text is not encoder noise, and a stale row would widen the floor and let the code
difference pass.

**Why the vectors moved is an inference from the reading taken at the move.** The two encoders read
the same ids on all 5,833 texts, so tokenizing is not the difference. At the basic graph level they
agree on all 397 vectors although the service's runtime is a minor release newer; at the committed
level they differ on 30% of bytes on both CPUs. Only the level changes between the two pairs, so the
difference sits in what the committed level adds, the part a runtime release can change. It is one
pair of releases on one day: a later release may move the committed level again, and the basic
level's agreement is a claim about this pair until a second pair is read.

**The cap question has one current answer, the table above, and no separate tool.** The old budget
tool counted items over the cap on a corpus that has since moved, and its one headline figure went
stale. `--statistic p5` reproduces the table. A report over named day files in TypeScript was not
built: nothing asks the question again, and it would need its own copy of the readability rule.

## See also

- [../../architecture/text-encoder.md](../../architecture/text-encoder.md) - the search encoder, its route and the wrapper this measurement runs under.
- [../../architecture/publishing/the-on-device-encoder-and-its-vectors.md](../../architecture/publishing/the-on-device-encoder-and-its-vectors.md) - why a vector must depend on its own text alone, and why parity is measured and not pinned.
- [../../concepts/search-quality.md](../../concepts/search-quality.md) - what the ranking these vectors feed is measured against.
- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - the machine-shared gate lock and the native text-encoder checks.
- [../host-metrics.md](../host-metrics.md) - the host fingerprints that name the CPU each job ran on.
