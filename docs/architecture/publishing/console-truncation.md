# What the truncation cap costs

**Last Updated**: 2026-12-26

The truncation cap removes words from an article before the model ever reads
them, and nothing about a published summary says it happened. The console says
it on two routes, and this page is what each figure is for.

**This is one question of the console rather than one route.**
[console.md](console.md) is the index - the two questions every panel names, the
five routes and the strip, the standing band and the one window that governs
every page.

The truncation cap is the one setting on this project that silently removes
words a reader might have got. Five figures answer five different questions
about it, and each one is on the surface that already owns its grain.

| Figure | Where | Grain | Read from |
| --- | --- | --- | --- |
| `Article read only in part` | the model table | one day | the eval ledger |
| `Read only in part, as a percent` | the model table | one day | the eval ledger |
| `Time to write one`, second figure | the model table | one day | the item-health ledger |
| `Too long to send` | the model table | one day | the item-health ledger |
| `n read only in part` | the run square's own label | one run | the item-health ledger |

**The run grain is a clause on a label and never a published figure.** Measured
2026-08-29 over the 19 committed runs, the count is 1 to 12 articles of 160 to
200 - 0.6 to 7.5 percent - and that swing is which articles the feeds carried
that hour. Drawn as a number beside the others it would read as the cap moving
when nothing about the cap moved. A run square is where run-level facts already
live, so it goes there and stops.

**The day grain divides by the rows its own flag answers for.**
`truncation_flagged` changed meaning at `CUT_FLAG_MEANS_A_CUT_FROM`, so a day
holding rows from both sides of that stamp has two populations in one column.
The count already excluded the older rows; the share divides by the same subset,
because a share whose numerator and denominator answer different questions is
not a share. Both are null - a dash, never a zero - on a day made only of older
rows.

**A cut is two cells of one row compared, and never a count against the cap.**
`source_words_before_cap > source_words` is the whole test
([../sources/item-health.md](../sources/item-health.md)). The alternative,
`source_words == int(truncation_cap_tokens / 1.3)`, moves the day the cap moves,
so a seven-day window spanning a cap change would mix two cut points - and it
calls an article cut when its body happens to end on the boundary. The column
is empty on every row a run wrote before 2026-08-28, and empty is not zero:
reading it as zero would call every one of those articles cut.

**What the cut cost is recorded here, not charted.** `hhem_full - hhem` over the
articles the cap cut is what a lost tail costs in faithfulness. Measured
2026-08-29 over all 2,683 committed score rows: **22 rows are cut**, and over
those 22 the delta runs **-0.0381 to +0.1235, mean +0.0039, median 0.0000**. It
is not on the page and will not be: it is a value between zero and one, which
the console refuses ([../../concepts/design-system.md](../../concepts/design-system.md)),
and at n=22 with a median of exactly zero it is not yet a result. The words are
the part that is publishable: over those 22 articles the cut removed a median of
1,009 words and at most 6,519, and `Article inputs cut before summarizing` on
`/console/model/` prints the words removed from example articles.

Authority: Jony, 2026-08-29, over Fowler's ordering constraint that this ships
before the cap moves - the first day at a new cap has to be measured by a
console that can already see it, or Guardrail #10 defeats the change.

**`Visuals published` counts only items whose `visual` is a `chart` in state
`rendered`**, which is what [visuals.md](visuals.md) requires so a diagram never
lands on the chart drawing's bill. Measured 2026-08-31 over the eleven committed
published days: 185 visuals, 185 of them charts, no other kind and no other
state - so the heading and the count agree today. The day a non-chart visual
publishes for real, either the count widens or the heading narrows;
`frontend/tests/console.spec.ts` holds the count to charts and says so.

**Two manifest keys keep an older name for the stage, and that is
deliberate.** `route_ms` and `items_routed` are published in fifteen days of
`run.json`, so the wire keeps that spelling, and the Python `RunRecord` reads them
as `decision_ms` and `items_decided`
([../contracts/schemas.md](../contracts/schemas.md)). Anybody tidying the
mismatch renames a persisted field.
## See also

- [console.md](console.md) - the console index: the two questions every panel names, the five routes, the standing band and the shared window.
- [../summarize/prompt.md](../summarize/prompt.md) - where the cap is applied, and what it is protecting.
- [../../reference/pipeline-cost.md](../../reference/pipeline-cost.md) - current runtime cost methodology.
- [../../concepts/summary-metrics.md](../../concepts/summary-metrics.md) - `truncation_flagged` and what one number about one summary can and cannot see.
