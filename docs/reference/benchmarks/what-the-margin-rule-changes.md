# What the renormalised margin rule changes, 2026-09-21

**Last Updated**: 2026-12-03
Living, one question one answer. The readings below were taken on one day and
the date is in the title; a re-run of this measurement REPLACES this page and
moves **Last Updated**, and git history holds what it said.

This is a historical measurement. The
[current similarity judge](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md)
uses the TypeScript serving API and does not use this token margin.

**At the window the judge asked for until today, the new rule can say nothing at
all.** The three tokens that came back were `NO`, `No` and ` NO`. Two of those
are the same verdict spelled twice and the third is not a legal opening, so one
verdict took every unit of legal mass and there was no second verdict to
subtract. The old rule answered 0.9997 by subtracting NO from itself. **So the
wider window is a requirement of the new rule and not an improvement on it** -
the two land together or the column empties.

**At the wider window the same reply reads 0.99994 against the old rule's
0.99970**, a difference of 0.00024 - about two hundredths of one percent on a
reply this model was certain about. That number says nothing about a reply the
model was torn about, which is the case the column exists for, and this page
cannot say what the difference is there.

**These weights split UNCLEAR across two tokens.** The vocabulary spells it
`UNC` + `LEAR`, and ` UNCLEAR` as ` UNC` + `LEAR`. A rule bucketing a window
against the three whole words would score UNCLEAR at zero on every reply these
weights ever write, and report a two-way gap as though three answers had been
weighed.

## Conditions

| | |
| --- | --- |
| Instrument, live measurement | The judge's then-current native completion request and retired Python launcher, using that run's preset |
| Instrument, census count | Every row the judge's earlier pair ledger held, read back through that ledger's own contract. The ledger and its rows are deleted, so this count cannot be repeated |
| Weights | `Qwen3.5-9B-Q4_K_M.gguf`, sha256 `03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8` - the file selected for this reading |
| Build | `b10444-5f754ea0e`, read off `/props` on the running process |
| Prompt | The judge's own system turn and the first two items of `tests/fixtures/contracts/digest-day`, rendered through the entry's turn markers |
| Grammar | `root ::= " "? ("YES" \| "NO" \| "UNCLEAR")`, unchanged by this work - its digest is still `c1d1b9dc`, which is what every committed row and the record itself carry |
| Sampler | `temperature` 0.0, `top_p` 1.0, `seed` 0 - the judging knob's temperature, as a shard sends it |
| Machine | 12th Gen Intel Core i7-1265U, 10 cores and 12 threads, 31.8 GiB. **Not the production runner** - what a token window contains is a property of the weights and the build rather than of the host, so a developer box answers this and could not answer a throughput one (Guardrail #2) |
| Date | 2026-09-21. Weights loaded in 15.2 s |
| Spread | Zero on the live measurement. Three runs at each width returned identical logprobs to sixteen significant figures, which is what temperature 0.0 and a fixed seed should give. The census count reads a fixed file, so it has no spread to report |

## The window, at both widths

One reply, asked twice. The content was `NO` both times.

| Width asked | Returned | Tokens that name one verdict | Dropped as naming none | Not a legal opening | Old reading | New reading |
| --- | --- | --- | --- | --- | --- | --- |
| 3 | 3 | `NO`, ` NO` - both NO | none | `No` | 0.99970 | **empty** |
| 25 | 25 | `NO`, ` NO`, `N` - NO; `YES` - YES; `UN`, `UNC` - UNCLEAR | the bare empty token, at rank 4 | 18 of 25 | 0.99970 | 0.99994 |

**The old reading does not move with the width**, because the two likeliest
tokens are `NO` and `No` at both. That is the measurement behind the claim that
widening the window alone buys nothing: the bucketing is what makes a wider
window mean something, and the width is what gives the bucketing a second
verdict to find.

**The token that names no verdict is really there.** It came back with an empty
spelling at rank 4 of 25 - higher than `YES`. A rule that credited it to all
three verdicts would have added the same mass three times. The margin over the
recorded window and the margin over that window with it removed are the same
value, which is the assertion the test makes rather than a number it quotes.

## What the column said before today

Every row the earlier pair ledger held, read on 2026-09-21 before the rule changed. 82 rows across
two day files, and all 82 carry a margin.

| Rows | Lowest | Quarter | Middle | Three-quarter | Highest | Mean | Spread |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 82 | 0.1082 | 0.6190 | 0.9001 | 0.9703 | 0.9943 | 0.7714 | 0.2715 |

Forty-one of the eighty-two sit above 0.90 and none below 0.10. Read against the
live measurement, **a large part of that spread is an artefact rather than a finding**:
the old rule subtracted a verdict's second spelling from its first whenever the
vocabulary offered one, and on the reply measured here it did exactly that.

## What this cannot settle

**How far the two readings differ across the historical rows.** Those rows
carried `first_token_probabilities` empty and were retired with their earlier
ledger, so the distribution of margin differences comes from live `pair-verdicts`
rows rather than a historical replay.

**Whether a reasoned verdict is a better verdict.** Measure reasoning cost and
accuracy directly on the active judge preset through the Council workflow and
holdout verdicts rather than scaling from retired model timings.

**What a margin THRESHOLD should be.** That is a reading over the active judge's
own replies under the renormalised rule.

## See also

- [`which-probabilities-the-server-returns.md`](which-probabilities-the-server-returns.md) - whether the numbers are the model's own or the grammar's, which is what makes renormalising real work.
- [`../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md`](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - the judge this column belongs to.
- [`../../architecture/summarize/model-boundary.md`](../../architecture/summarize/model-boundary.md) - why the layer hands back the raw window and computes no margin.
