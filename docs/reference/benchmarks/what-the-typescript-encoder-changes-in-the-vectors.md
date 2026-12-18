# What the TypeScript encoder changes in the vectors

**Last Updated**: 2026-12-18

When the TypeScript search encoder writes a published search vector in place of Python's encoder,
how far does the vector move, and does a reader's search, a label or the coherence column notice?
This is the record of that measurement: its inputs, its conditions, the instrument that
reproduces it and, once one is taken, its readings.

**No reading has been taken yet.** The first reading is taken on the first closed UTC day whose
runs all started after the Python tokenizer 1.x change merged; a day with a run that started before
it would put a tokenizer change inside the noise floor. Until that reading is written below, this
page holds the method only, and no figure on it is a result.

The decision the reading feeds belongs to the user and is not taken here: whether published
vectors change writer, whether history is re-encoded and whether a writer field is added. The
statistics are a recommendation, never a go.

## Conditions

| | |
| --- | --- |
| Instrument | `backend/utilities/measure_encoder_parity.py`, wrapped by `services/text-encoder/src/run-search-encoder-task.ts` so the arm that is measured is the route production uses |
| Reader's tokenizer | `frontend/scripts/tokenize-like-the-reader.mjs`, the frontend's installed library under Node and under Bun |
| Service's token ids | `services/text-encoder/scripts/read-search-token-ids.ts`, the loader the route calls |
| Image, CPU model and flags | Recorded in the reading's `conditions`; not yet read |
| Versions (Python libraries, service runtimes, Node, Bun, reader's library) | Recorded in the reading's `conditions`; not yet read |
| Named day | Not yet read |
| Date | Not yet read |

The committed vectors record neither the CPU nor the kernels that wrote them, so every reading
carries its own machine. A reading is a claim about that machine: it cannot settle another CPU
class (AVX2 against AVX-512 integer kernels), the browser's WebAssembly kernels or a later engine
release.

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
| The named day | Its items that earn a vector (`text_for`, then `is_readable`), its committed bytes, and its committed eval rows | Counted in the reading |
| Labelled queries | `tests/fixtures/search/retrieval-queries.json` and the six days it names | 60 queries, 297 labelled answers, 2,237 items on 6 days (2,235 earn a vector) |
| Dev split | `corpus/reference-dataset-1/splits/dev.txt` and the articles it names, headline then body; the labels and the test split are never read | 312 articles |
| Comparison targets | The four comparison groups' target texts from `config/` | 48 texts |
| Boundary strings | Two strings whose ids the browser fixed at a punctuation boundary | 2 |

At the plan's estimate of 140 ms a text on a loaded developer machine, one pass over about 6,300
texts is roughly 15 minutes an arm; the first reading replaces that estimate with the runner's own
rate.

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
| P6 | T at the engine's basic graph level against P at basic, and P3 and P4 for the basic-level corpus, with the time a text takes at each level | The same arms at the committed level | None; it prices re-encoding at the basic level | Diagnostic |
| P7 | Coherence of the day's published summaries, per item: the committed eval value (C), a Python re-encode (P) and the service (T) | P against C | The largest per-item T-against-P gap no wider than the largest per-item P-against-C gap | Decides for coherence |

A decision in P4 is one (article, group) outcome, so one article gives four, and 1% of 312
articles is at most 12 flips of 1,248; the per-target cells that differ are listed beside, each
with both scores and its gap to the threshold.

## Readings

None yet. Each row below is filled from the instrument's reading when it is taken, with the
reading's conditions above, and a re-run replaces the figures.

| Id | Reading | Baseline beside it | Verdict |
| --- | --- | --- | --- |
| P1 | Not yet read | | |
| P2 | Not yet read | | |
| P3 | Not yet read | | |
| P4 | Not yet read | | |
| P5 | Not yet read | | |
| P6 | Not yet read | | |
| P7 | Not yet read | | |

The first reading's P-against-C figures are the floor, written out here and kept by every later
reading: a figure wider than the recorded floor is a finding handed to the user and fails nothing.

## What this cannot settle

- **Other CPU classes.** The kernels an integer MatMul runs differ by instruction set, and the
  committed vectors record none.
- **The browser's own kernels.** The reader's tab runs WebAssembly; this compares the library's
  token ids and not its arithmetic.
- **A later engine release.** The figure is for the versions in the conditions; a lock change is a
  reason to re-run, which is the recipe below.
- **Recall as a quality figure.** The labels were pooled from an index that saw part of the corpus,
  so the count of answers found is a lower bound.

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
inputs are the same either way.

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

**A coherence value is compared only with the words it scored.** An eval row carries the digest of
the words it was computed on, so a published summary is joined to the row whose digest equals its
own, the latest where several do. A row scored on other words is set aside and counted: a changed
text is not encoder noise, and a stale row would widen the floor and let the code difference pass.

**Production's decision code is used, not copied.** Section and lens decisions come from the
command the work stage runs, and event and entity decisions from `classification.py`; the
instrument computes the scores itself, because the classification context holds Python's session,
and hands them to that code. A test holds its Python arm equal to `collect_label_evidence`.

## See also

- [../../architecture/text-encoder.md](../../architecture/text-encoder.md) - the search encoder, its route and the wrapper this measurement runs under.
- [../../architecture/publishing/the-on-device-encoder-and-its-vectors.md](../../architecture/publishing/the-on-device-encoder-and-its-vectors.md) - why a vector must depend on its own text alone.
- [../../concepts/search-quality.md](../../concepts/search-quality.md) - what the ranking these vectors feed is measured against.
- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - the machine-shared gate lock and the native text-encoder checks.
