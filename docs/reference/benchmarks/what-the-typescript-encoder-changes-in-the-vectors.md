# What the TypeScript encoder changes in the vectors

**Last Updated**: 2026-12-19

When the TypeScript search encoder writes a published search vector in place of Python's encoder,
how far does the vector move, and does a reader's search or a label notice? This record gives that
measurement's inputs, conditions, and readings. It also preserves P7, the historical coherence
comparison removed in commit `604a8066777b413ac2087a174a2a904dc89bdc00`; P7 is no longer runnable,
and its measured results below are unchanged.

**The first reading, over 18Dec's vectors, says the two encoders read the same token ids and write
different vectors.** The service differs from Python on 390 to 392 of 397 vectors, by up to 3 int8
steps and on 30.2% of bytes; the committed bytes differ from a fresh Python re-encode on 3.3% to
5.6%. A reader's search, the mixed corpora and the label decisions hold their bars, the labels
with no margin (a 13th flip would fail); the vector row and the coherence row fail theirs. At the
engine's basic graph level the service and Python agree on every vector. The reading was taken
twice on 19Dec, on two runners that GitHub gave different CPUs (the Intel runner and the AMD
runner below), and every verdict is the same on both.

The decision the reading feeds belongs to the user and is not taken here: whether published
vectors change writer, whether history is re-encoded and whether a writer field is added. The
statistics are a recommendation, never a go.

## Conditions

| | Intel runner (first run) | AMD runner (second run) |
| --- | --- | --- |
| Taken | 19Dec, about 00:30 UTC | 19Dec, about 01:02 UTC |
| Named day | 18Dec: 6 runs (the first a 3-item dispatch), 397 items | The same day, the same bytes |
| Machine | GitHub-hosted `ubuntu-latest`, image `ubuntu26` 20261214.36.1, 4 vCPUs, one job alone | The same image and size |
| CPU | Intel Xeon Platinum 8573C (AVX-512 with VNNI) | AMD EPYC 7763 (AVX2) |
| Python arm | Python 3.12.16, onnxruntime 1.29.0, tokenizers 1.0.0, numpy 2.5.5 | The same |
| Service arm | Bun 1.3.13, onnxruntime-node 1.30.0, transformers.js 4.3.2, graph level `all`, weights `afdb6f1a...` | The same |
| Reader's tokenizer | Node 22.24.0 and Bun 1.3.13, transformers.js 3.8.1 | The same |
| Instrument | `backend/utilities/measure_encoder_parity.py`, wrapped by `services/text-encoder/src/run-search-encoder-task.ts` so the arm that is measured is the route production uses | The same, plus the speed passes |
| Reader's ids | `frontend/scripts/tokenize-like-the-reader.mjs`, the frontend's installed library under Node and under Bun | The same |
| Service's ids | `services/text-encoder/scripts/read-search-token-ids.ts`, the loader the route calls | The same |

The committed vectors record neither the CPU nor the kernels that wrote them, and the day's six
runs ran on GitHub-hosted runners, whose CPUs vary: the two readings landed on different ones. So
every reading carries its own machine. A reading is a claim about that machine: it cannot settle
another CPU class, the browser's WebAssembly kernels or a later engine release.

The day's vectors were written by six assemble jobs, one per run, and the committed host
fingerprints name their CPUs: AMD EPYC 9V74 (run 6, 78 items), AMD EPYC 9V45 (run 4, 79), AMD
EPYC 7763 (run 2, 79), Intel Xeon 6975P-C (run 5, 79) and Intel Xeon 6973P-C (runs 1 and 3, 82).
Neither reading's CPU wrote more than 79 of the 397 vectors (the EPYC 7763 wrote run 2's) and the
Xeon Platinum 8573C wrote none, so the floor below is a distance from a mixture of five other
models, and this reading cannot split it by writer.

## What is compared

Three populations over the same texts:

- **C** - the committed bytes of the named day.
- **P** - Python's encoder (`backend/idhazh/embed.py`) re-encoding on the measuring machine.
- **T** - the search service through its route and `SearchEncoderClient`, with the float vector
  rounded to int8 by the one Python `quantise`, so only the float vector differs.

P against C is the floor: P runs the code that wrote C, so the gap is the machine and the time,
which production already rotates through. T against P isolates the code on identical hardware.
Both are read over the same keys; a statistic that read fewer inputs than it was named says so,
and one whose coverage does not add up stops the run.

## Inputs

Each is named, and none is found by listing a directory:

| Input | What | Size |
| --- | --- | --- |
| The named day | 18Dec: its 397 items, every one earning a vector and carrying a committed one, and its 528 committed eval rows (396 items usable for coherence) | 397 items |
| Labelled queries | `tests/fixtures/search/retrieval-queries.json` and the six days it names | 60 queries, 297 labelled answers, 2,237 items on 6 days (2,235 earn a vector) |
| Dev split | `corpus/reference-dataset-1/splits/dev.txt` and the articles it names, headline then body; the labels and the test split are never read | 312 articles |
| Comparison targets | The four comparison groups' target texts from `config/` | 48 texts |
| Boundary strings | Two strings whose ids the browser fixed at a punctuation boundary | 2 |

The day is the first closed UTC day whose runs all started after the Python tokenizer 1.x change
merged (17Dec had a run that started before it, which would put a tokenizer change inside the
floor). It holds fewer items than a usual December day (474 to 624), because it opened with a
3-item dispatch run: one vector is 0.25% of the day, and 1% of it is 3 vectors, so compare shares
and not counts with another day's reading. Both phases took 6 minutes on the Intel runner and 15
on the AMD runner (the second with the speed passes; the whole job, installs included, took 7 and
16), against the 47 minutes that an estimate of 140 ms a text gave.

## The statistics

Thresholds are estimates the user may overrule; they shape the recommendation and are not part of
the instrument's own check, which is that it reproduces itself. Each is a flag of the instrument
with the value below as its default.

| Id | Statistic | Baseline | Threshold (estimate) | Role |
| --- | --- | --- | --- | --- |
| P1 | Token ids of T, of P and of the reader's tokenizer (Node and Bun) over every named text | P against the reader: its own misses | Zero T-against-P misses, and T-against-reader no worse than P-against-reader | Decides |
| P2 | Worst cosine and worst byte delta between T and P on the named day | P against C, the floor; if that pair is byte-clean, the int8 grid | T-against-P no worse than P-against-C; if P-against-C is clean, at most one int8 step (1/127) on at most 1% of vectors | Decides |
| P3 | Labelled answers found at the slot count, over the committed, P-made, T-made and two alternating-day corpora, query vectors from P held fixed | The P-made corpus; the committed corpus beside | The T-made corpus finds at most two fewer answers than the P-made one, and each mix no fewer than the lower of the two | Decides |
| P4 | Label decisions (section, lenses, events, entities) over the dev split, each arm encoding its own targets, with production's decision code | Decisions from P | At most 1% of (article, group) decisions flip | Decides for tags |
| P5 | Byte-identical share, median cosine, top-10 neighbour lists, and from one untruncated pass the share of texts cut at each cap from 128 to 512 and the tokens each cut drops | P against C | None | Diagnostic |
| P6 | T at the engine's basic graph level against P at basic, and P3 and P4 for the basic-level corpus, with the time the day's texts take at each level | The same arms at the committed level | None; it prices re-encoding at the basic level | Diagnostic |
| P7 | Historical coherence comparison of the day's published summaries, per item: the committed eval value (C), a Python re-encode (P) and the service (T) | P against C | The largest per-item T-against-P gap no wider than the largest per-item P-against-C gap | Historical; no longer runnable |

A decision in P4 is one (article, group) outcome, so one article gives four, and 1% of 312
articles is at most 12 flips of 1,248; the per-target cells that differ are listed beside, each
with both scores and its gap to the threshold.

## Readings

Each figure is read on the two runners, as `Intel / AMD`; where one figure is given, both runners
gave it. A reading holds counts, ids and numbers, never an article's text.

| Id | Reading | Baseline beside it | Verdict |
| --- | --- | --- | --- |
| P1 | The service's ids equal Python's on 5,833 of 5,833 texts (day 397, six days 2,234, dev split 312, queries 60, comparison targets 48, summary sentences 2,780, boundary strings 2). The reader's library differs from both on 577 texts, all by the closing separator at the cap: the day 266 of 397, the dev split 299 of 312, the six days 12 of 2,234. Node and Bun agree on every text | Python against the reader: the same 577 texts | Holds |
| P2 | The service against Python: 5 / 7 of 397 vectors byte-identical; 30.2% / 30.2% of bytes differ; 207 / 214 vectors differ by more than one step; worst byte 3 / 3 steps; worst cosine 0.9927 / 0.9930 | The floor, below: Python against the committed bytes, 306 / 245 identical, 3.3% / 5.6% of bytes, worst byte 2 / 2 steps, worst cosine 0.9953 / 0.9949 | **Failed**: the service moves 9.1 / 5.4 times the floor's share of bytes, and one step further at the worst |
| P3 | Of 297 labelled answers the service-made corpus finds 198 / 197, the Python-made 194 / 195 and the committed 195 / 195; the mixes (service on days 1, 3, 5; on days 2, 4, 6) find 195 and 196 / 196 and 198. Eight answers moved between the Python-made and service-made corpora on each runner (6 / 5 gained, 2 / 3 lost), each within 0.012 of the last result slot | The Python-made corpus. Bar: the service-made corpus finds at most 2 fewer, and each mix no fewer than the lower of the two | Holds: the service finds 4 / 2 more, and both mixes are above the Python-made corpus |
| P4 | 12 of 1,248 label decisions flip (0.96%): sections 7 / 6, events 3 / 3, entities 2 / 3, lenses 0 / 0. 356 / 350 decisions (28.5% / 28.0%) sit within 0.022 / 0.021 of a threshold | Decisions made from Python's vectors. Bar: 1%, which is 12 | Holds with no margin: a 13th flip fails |
| P5 | Top-10 neighbour lists equal to Python's: 27 / 15 of 397 (6.8% / 3.8%), with 9.5 of the 10 neighbours kept on average (mean overlap 0.947 / 0.946); median cosine to Python 0.9960 / 0.9960. The cap table below holds the cut shares | Python against the committed bytes: 232 / 160 lists equal (58.4% / 40.3%), mean overlap 0.988 / 0.979 | Diagnostic |
| P6 | At the basic graph level the service equals Python at basic on 397 of 397 vectors, although its runtime is newer (1.30.0 against 1.29.0). Against Python at today's committed level the service at basic is as far as at the committed level: 30.4% / 30.1% of bytes, worst 3 / 2 steps. Of 297 answers it finds 195 / 196 (Python-made 194 / 195). 16 of 1,248 label decisions flip (1.28%; sections 8 / 9, events 5 / 4, entities 3 / 3). Speed on the AMD runner over the 397 day texts: service 47.1 ms a text at the committed level and 52.3 at basic (10.9% slower); Python 47.7 and 46.8 (2.0% faster) | The same arms at the committed level: the service differs from Python on 392 / 390 of 397 vectors, 12 label decisions flip | Diagnostic: recall holds, label flips are over the 1% bar by 4 |
| P7 | Historical reading: coherence of 396 of 397 published summaries (one scored row holds no coherence and is set aside): the service against Python, largest per-item gap 0.0147 / 0.0174, median 0.0016 / 0.0017, 95th percentile 0.0061 / 0.0060 | Python against the committed value: largest 0.0040 / 0.0085, median 0.0000 / 0.0000, 95th percentile 0.0002 / 0.0010 | **Historical failure**: the largest gap is 3.7 / 2.0 times the floor's |

The instrument reproduced itself on both runners: each arm encoded 407 of 407 texts again,
reversed and in other groups, and read the same vectors.

**The floor, written out.** A fresh Python re-encode does not reproduce the committed bytes, and
how far it falls short depends on the runner's CPU. Every later reading keeps these figures; a
figure wider than them is a finding handed to the user and fails nothing.

| Python against the committed bytes | Intel runner | AMD runner |
| --- | --- | --- |
| Vectors byte-identical | 306 of 397 (77.1%) | 245 of 397 (61.7%) |
| Bytes that differ | 3.31% | 5.64% |
| Vectors differing by more than one step | 5 | 13 |
| Worst byte difference, worst cosine | 2 steps, 0.9953 | 2 steps, 0.9949 |
| Top-10 neighbour lists equal | 232 of 397 | 160 of 397 |
| Coherence, largest per-item gap | 0.0040 | 0.0085 |

The service's distance from Python does not move with the CPU: 30.15% of bytes on the Intel
runner and 30.21% on the AMD runner. The floor moves by 2.3 points of bytes, so the code
difference is the larger and the steadier of the two.

**Where the reading touches a reader.**

- Search: 8 of 297 labelled answers change place between the two corpora; the service-made
  corpus finds 4 more answers on the Intel runner and 2 more on the AMD runner.
- Nearest items: 370 / 382 of 397 items would show at least one different item among their ten
  nearest, 0.5 of the ten on average.
- Labels: 12 of 1,248 (item, group) decisions flip, each within 0.022 of its threshold; sections
  carry 7 / 6 of them, 2.2% / 1.9% of the 312 articles.
- Coherence column: a median shift of 0.0016 on a 0 to 1 scale, the largest 0.0147 / 0.0174.
- Vectors written again: a change for new days only writes about 400 to 600 a day; re-encoding the
  archive writes all of about 44,100, of which about 98% would carry different bytes if this day
  is typical.

**Cut shares by token cap** (the share of texts whose length with both special tokens is past the
cap; a pass of Python's tokenizer, the same on both runners):

| Cap | 128 | 160 | 192 | 224 | 256 | 320 | 384 | 448 | 512 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Named day (397) | 92.4% | 91.2% | 87.9% | 82.4% | 67.0% | 26.7% | 9.6% | 3.0% | 1.3% |
| Six days (2,234) | 72.5% | 42.1% | 15.4% | 3.4% | 0.5% | 0.0% | 0.0% | 0.0% | 0.0% |
| Dev split (312) | 100.0% | 100.0% | 99.4% | 97.4% | 95.8% | 92.3% | 87.8% | 81.1% | 75.3% |

At the committed cap of 256 a cut text loses a median of 46 tokens (95th percentile 188) on the
named day, 733 (4,948) on the dev split and 13 (24) on the six days.

## What this cannot settle

- **Other CPU classes.** Two were read: AVX-512 with VNNI and AVX2. The floor moved between them
  and the service's distance from Python did not; a third class, or a new runner image, may move
  either. The committed vectors record no CPU, and the day's six runs wrote them on a mixture, so
  the floor is a mixture too.
- **The browser's own kernels.** The reader's tab runs WebAssembly; this compares the library's
  token ids and not its arithmetic.
- **A later engine release.** The figure is for the versions in the conditions; a lock change is a
  reason to re-run, which is the recipe below.
- **Recall as a quality figure.** The labels were pooled from an index that saw part of the corpus,
  so the count of answers found is a lower bound.
- **Other days.** One day of 397 items was read. The shares are the figures to compare.

## Re-running it

From the repository root, with Python's `[dev]` install, Bun, Node, the frontend's `npm ci` and
the text-encoder package's frozen install:

```text
bun run services/text-encoder/src/run-search-encoder-task.ts -- --
python backend/utilities/measure_encoder_parity.py --day <closed UTC day> --out reading.json
```

(One command line: the wrapper's arguments, then the command it wraps. `bun run` needs its own
delimiter first, hence the two.) The reading is a JSON file of counts, keys and numbers; no text of
an article, summary or query is written. The printed table lists the rows that did not hold first.
The instrument exits 0 when a reading was written, whatever it says, and 2 when it could not
reproduce itself: each arm encodes the day's texts again, reversed and in other groups, and an
encoder that lets a text's vector depend on its neighbours is caught there.

P6 runs the second phase, `--graph-level basic`, against a service whose
`graph_optimization_level` in `config/text-encoder/search-settings.json` is `basic`; the
instrument refuses to run against a level other than the one it is told to expect. Run alone on
the machine, with nothing else on it: a neighbour moves every figure.

`--statistic` narrows a run to the named rows of the table (`p1` to `p5`, `p7`); the named
inputs are the same either way. `--timing-passes` sets how many times each arm encodes the day's
texts for the speed comparison (3 by default); the median pass is the figure.

**On a runner.** The two readings above ran as one `ubuntu-latest` job on a branch named
`measure-encoder-parity-<closed UTC day>` that was never merged, so no measurement data entered
the repository: install the text-encoder and label-planner packages with their frozen lockfiles,
`npm ci` in `frontend`, `pip install -e .`, run the two phases above, the second after setting
the level to `basic` in the checkout, and keep the readings as a run artifact. Which CPU the job
lands on is GitHub's choice, so read `conditions` before comparing two readings.

## Design rationale

**The service's token ids come from its loader, not from the route.** The route answers a count
for each text and never ids. A statistic that compares the ids a process reads with Python's and
the reader's has to ask the loader the route calls, and the script that does so reports the
identity it loaded; the instrument refuses ids from a process whose identity is not the running
one's.

**The reader's library cuts a long text at the cap without the closing separator.** The tab's
library slices to the cap and keeps no `[SEP]`; Python's tokenizer and the service keep it. The
service and Python therefore differ from the reader on every text that reaches the cap, in the
same way, and the instrument sorts that difference from any other. The browser embeds a short
query, which seldom reaches the cap, so the difference reaches a reader only on the rare query that
does.

**Historical P7 compared each coherence value only with the words it scored.** An eval row carried the digest of
the words it was computed on, so a published summary is joined to the row whose digest equals its
own, the latest where several do. A row scored on other words is set aside and counted: a changed
text is not encoder noise, and a stale row would widen the floor and let the code difference pass.

**Production's decision code is used, not copied.** Section and lens decisions come from the
command the work stage runs, and event and entity decisions from `classification.py`; the
instrument computes the scores itself, because the classification context holds Python's session,
and hands them to that code. A test holds its Python arm equal to `collect_label_evidence`.

**The floor is not byte-clean, so the bar is relative.** A fresh Python re-encode matched the
committed bytes on 306 of 397 vectors on one runner and 245 on the other: the day's vectors came
from several jobs on different CPUs, and an int8 kernel rounds by instruction set. A bar of
"byte-identical" would fail the code that wrote the bytes, so the service is held to the floor over
the same texts, and to one int8 step only where the floor is clean.

**Why the vectors move is an inference from this reading.** The two encoders read the same ids on
all 5,833 texts, so tokenizing is not the difference. At the basic graph level they agree on all
397 vectors although the service's runtime is a minor release newer; at the committed level they
differ on 30% of bytes on both CPUs. Only the level changes between the two pairs, so the
difference sits in what the committed level adds, the part a runtime release can change. It is one
pair of releases on one day: a later release may move the committed level again, and the basic
level's agreement is a claim about this pair until a second pair is read.

## See also

- [../../architecture/text-encoder.md](../../architecture/text-encoder.md) - the search encoder, its route and the wrapper this measurement runs under.
- [../../architecture/publishing/the-on-device-encoder-and-its-vectors.md](../../architecture/publishing/the-on-device-encoder-and-its-vectors.md) - why a vector must depend on its own text alone.
- [../../concepts/search-quality.md](../../concepts/search-quality.md) - what the ranking these vectors feed is measured against.
- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - the machine-shared gate lock and the native text-encoder checks.
- [../host-metrics.md](../host-metrics.md) - the host fingerprints that name the CPU each job ran on.
