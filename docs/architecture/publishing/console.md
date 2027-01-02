# Which console panel answers what

**Last Updated**: 2026-12-31

The console tells an operator what happened to the pipeline; the digest tells a
reader what happened in the world. This page owns the routes and panel placement.

## Rendering direction

- Panels over published Parquet ledgers fetch their declared columns and dates
  in the browser through `sliceOnce`, with recent live snapshots by default
  and packed history as the fallback. Their ledger values are not embedded in HTML.
- All console charts use native components and d3 helpers. ECharts, its option builders and its server-side SVG renderer are absent. Keep the shared sizing, readout and loading rules.
- Keep query and presentation logic shared across routes. A new panel must not add its own parser, data URL builder or independent interpretation of a recorded measurement.
- Design loading, empty, missing and failed states per panel. A failed request must not blank the route or hide usable content.

Private inputs remain build-time exceptions: Pipelines reads manifests, published
item facts and day metrics; Summaries keeps its retained cards, daily model-work
figures and bounded publication dates. Those inputs
are not newly published by removing the chart engine. Hardware's page carries
configuration and words, then asks its three native ledgers in the browser.
Existing route shells remain prerendered; Operations, Thinkle and Data explorer use a static app shell. New data panels
follow browser-owned delivery, not these exceptions.

The detailed requirements are in [Telemetry Intent](../../concepts/telemetry-intent.md),
[how a console chart gets its data](../../concepts/console-design/how-a-console-chart-gets-its-data.md)
and [console-charts.md](console-charts.md). Static hosting remains; browser rendering
does not require a runtime backend.

## Where each rule lives

| Page | Owns |
| --- | --- |
| This page | The console's questions, routes and panel placement |
| [what-sits-above-every-console-route.md](what-sits-above-every-console-route.md) | Shared navigation, window control and on-demand source dates |
| [which-console-surfaces-follow-the-window-and-which-say-why-not.md](which-console-surfaces-follow-the-window-and-which-say-why-not.md) | The time-window control and declared exceptions |
| [what-the-pipelines-route-draws.md](what-the-pipelines-route-draws.md) | Run health, failures, stage costs and retained visual attempts |
| [how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md](how-chart-drawing-is-reported-and-the-rule-it-is-judged-against.md) | Chart-drawing outcomes and their retirement rule |
| [why-a-summary-was-doubted-and-what-the-checker-measures.md](why-a-summary-was-doubted-and-what-the-checker-measures.md) | Retained summary measurements and their data boundaries |
| [who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md) | Sources and feed failures |
| [what-the-guardrails-tab-draws.md](what-the-guardrails-tab-draws.md) | Canary coverage and whether planted attacks succeeded |
| [what-the-topics-tab-draws.md](what-the-topics-tab-draws.md) | How well the topic tree groups the news, and what became of each event |
| [console-machine.md](console-machine.md) | Hardware and whether performance figures are comparable |
| [console-truncation.md](console-truncation.md) | The effect of the article truncation cap across routes |
| [console-site-size.md](console-site-size.md) | Published-site growth and deploy limits |
| [console-charts.md](console-charts.md) | Shared chart geometry, interaction and missing-data marks |
| [console-payloads.md](console-payloads.md) | Current data delivery and its remaining migration work |
| [telemetry-series.md](telemetry-series.md) | What each measurement covers |
| [../../concepts/console-design.md](../../concepts/console-design.md) | Wording, ranking, colour and presentation |

## The console answers two questions, and every panel names which

**Is it working?** A status panel shows central values or counts across the
subsystems it covers. **What is broken?** A diagnostic panel shows the extreme
and the individual responsible within one subsystem. Its heading and content
must answer the same question.

Pipelines and Summaries open on a status summary before the detail it
qualifies; the other routes open on their first comparison.
Declare the question in `data-panel-question`. No repeated global verdict band
or cross-route metric sentence sits above those comparisons.

| Surface | Role |
| --- | --- |
| Pipelines glance cards | Route status over the selected window |
| Pipelines `Run health` | Published against planned, by day and run; the first panel below the glance cards |
| Remaining Pipelines panels | Stage failures and costs |
| Summaries, Judgement and Voices | Writing, judgement and source diagnostics below each route's summary |
| Hardware panels | Machine-specific constraints and failures |

Keep the first useful chart visible without making an operator scroll through
diagnostics before reaching the status that explains them. Figures must be
legible, tables must fit their container, and titles must use plain words.

## Console routes

| Path | Label | What it answers |
| --- | --- | --- |
| `/console/` | **Pipelines** | Did the runs work, and what did each stage cost? |
| `/console/operations/` | **Operations** | When did Pages publish, how many ledgers did Live telemetry pack, what did Council report, and what did Gardener write, defer or repair? |
| `/console/machine/` | **Hardware** | Which hardware ran the work, and how much did it vary? |
| `/console/model/` | **Summaries** | What was written, what did it cost, how did the digest group articles, and how were Top stories selected? |
| `/console/judgement/` | **Judgement** | What did the nightly content-similarity Judge see and decide, did any planted attack succeed, and how well does the topic tree group the news? Three tabs, `similarity/`, `guardrails/` and `topics/` |
| `/console/voices/` | **Voices** | Who supplied the published articles? Classification (`classification/`) shows what the model said they are. Content Curation (`ranking/`) shows feed checks, recovery, selection and publication outcomes. |
| `/console/thinkle/` | **Thinkle** | Did each day have a thinkle, what did its checks say, and why that story? Also Operations' `thinkle/` tab. |
| `/console/data-explorer/` | **Data explorer** | What do the ledgers hold, and what does a question of my own return? |

**Operations, Thinkle and Data explorer draw in the browser.** Each has its own static
entry shell so a direct visit returns HTTP 200. The shell contains no chart or
evidence; the browser reads the existing staged records. Data explorer fetches
its registry, indexes and files after the operator chooses a question.
Operations and Thinkle are not verdicts in the saved Console band.

[Thinkle's](thinkle.md) view reads the `thinkle-runs` ledger alone and shows no
word or drawing of any thinkle. Its page and the Operations tab mount the same
view, whose panel order and three knobs are in `config/console/thinkle.json`.
How much a story trait moves the pick is read as pick against chance, never as a
table of weights, because a weight is not influence; it waits for
`influence_min_days` days of model picks, and names a lean only when the picks
stray `influence_z` standard deviations further than blind picks would.

Feed and source panels belong to Voices, not Pipelines. Keep `/console/` as the
Pipelines address; renaming a label is not a reason to break an existing bookmark.
Shared navigation and window behavior follow their owning pages above.

Model read/write timing (`item-cost`) sits beside throughput on Summaries.
The whole-summary duration distribution (`write-cost`) sits after stage timings
on Pipelines. Moving a panel does not change its clocks or evidence endpoint:
item-cost uses item-health alone, while write-cost keeps the common item-health
and summary-quality-evals endpoint. Both retain item-health's own first-day
clamp and print their selected UTC bounds.

Summaries retains model-work cards, throughput, item cost, daily length cutoffs,
HHEM faithfulness with a note where its full-article reading differs, checking
cost and summary length. [Article input and compression](../../concepts/console-design/what-the-quality-and-source-panels-draw.md#article-input-length-separates-extraction-from-summarizing)
aligns evaluated inputs and extraction cuts under the same UTC control. Its daily
table lists work counts and timings. Mixed reason
breakdowns and source doubt rankings have no panel, query or private aggregate.

### Each route owns its config, expectations and gate drivers

`config/console/<route>.json` owns that route's panel groups, judged ids,
route-only numeric knobs and headline directions. Shared knobs remain in `config/appearance.json`.
The [appearance config page](../../concepts/config/appearance.md#console-surface)
defines the keys, validation and the single `__CONSOLE__` build-time value.
Only route files and the server config loader import its reader; shared panels
take config as props. The layout reads the active route's groups for jump links,
even when the route has no server load.

The browser suite checks one representative console journey and shared
layout, plus an independent telemetry-month failure/retry boundary.
Route-specific evidence and deterministic reader behavior belong in
their integration and contract tests. Do not create a browser case for every
panel, route, viewport, theme or evidence state. Keep design review on the
changed surface rather than turning the route inventory into a gate matrix.

Tests use named fixtures and the explicit retained-spec inventory, not a
repository walk. Adding a route does not require another browser driver,
expectation matrix or suite of presentation assertions.

### A label is not an address

Use **Summaries** for the output and **Hardware** for the machine. **Judgement**
names the activity, and **Voices** is the source route's chosen label. These
reader-facing names do not require route ids, paths or data keys to change.
**Sources** was rejected because it already means a configured feed in this
repository. Voices names the people and organizations contributing to the
published corpus, so it covers the route's classification and curation evidence
without changing feed vocabulary.

### Every panel title is a noun phrase

Name the information shown, not the implementation: no trailing question mark
or opening auxiliary verb. `What`, `Which` and `How` are valid when they name
the content rather than ask a question. A grammatical title must still explain
what the operator learns; mechanism names alone are not enough.

Copy changes keep stable addresses. Summaries' retained section is
`Model figures by recorded day`, not a claim about live work today.

## Operations separates judging from data upkeep

[Operations](what-operations-draws.md) keeps Council's workflow timeline and
the Gardener write calendar separate under the same UTC preset. Judge results stay
on Judgement, digest production stays on Pipelines, and resource measurements
stay on Hardware.

## Summaries draws the grouping that was published

The full-width **Digest grouping** section follows **Article input and
compression**. **Story groups in the digest** (`#merged-stories`) is a five-tab
horizontal clustering workbench (`RouteTabs`) paired with a `By run | By day`
grain selector (`SlidingGroove` over `projectRunDaySeries`) and synchronized
selection pins (`PinChip`). Inactive tabs stay unmounted, per-run grain
activates only when at least one UTC date in the window holds two or more
revisions, wide windows (`>= 30` days) settle automatically to daily grain, and
each chart scopes its `recipe_sha256` setup-change rules to its own measured
observations:

- **Coverage & Outlets (`coverage`):** Plots grouped articles and largest group
  size with `recipe_sha256` setup-change markers, bridging retired
  `story-grouping` (`2026-12-04..2026-12-07`) only onto dates absent from
  `story-clusters`, alongside active-selection-synced non-overlapping parts for
  multi-outlet vs single-outlet groups and 36-hour earlier-edition links plus
  skip reasons.
- **Cohesion & Separation (`geometry`):** Plots the group-tightness corridor
  (mean, 10th-percentile and weakest group-centre similarity in `%`) on a tight
  window around the configured `policy.floor_min` from `config/cluster-stories/`,
  paired with grouped vs all-article separation (`25%` target) and density
  separation (`15%` target), within-to-between scatter (`150%` ceiling),
  between-to-within variance ratio and grouped median summary length in words.
- **Crowding & Guardrails (`guardrails`):** Plots 10-nearest-neighbor crowding
  skewness (`1.5` watch and `3.0` ceiling guides), paired with separate
  non-overlapping tracks for accepted merges vs candidate pairs vetoed by
  compatibility guards. Historical verifier outcomes remain readable; new
  rows carry compatibility zeros rather than live verifier results.
- **Judge & Purity (`purity`):** Lazily slices `threshold-history` when opened,
  resting its lede and readout on the newest judged night in the window with
  that night's explicit UTC date, to plot inverse-probability-weighted
  false-merge and missed-merge rates (`<= 5%` ceiling), Judge precision, recall
  and precision-weighted score, and decision-stratum verdicts.
- **Lifecycle & Runtime (`runtime`):** Plots encoding and clustering seconds
  against the 15 min conflict-retry budget, paired with cached vectors vs fresh
  encodings and 36-hour active, merged and expired group counts. Its legacy
  verifier series stays available for historical rows; new rows use a
  compatibility zero.

The browser slices `story-clusters` through the shared reader and adds one lead
per group to the recorded folds; the largest group already includes its lead.
The window share divides grouped articles by assessed articles on observed
dates. Historical `2026-12-07` rows read back with `null` on unrecorded rollup
columns rather than invented zeros. New `story-clusters` rows retain the four
legacy verifier columns as compatibility zeros for the existing ledger schema,
historical queries and compaction; they are not current measurements. A gap
never moves the requested dates or becomes a zero; a zero requires an assessment
with no groups. Older digests are not replayed. See
[the grouping observation](autotune-content-similarity.md#what-the-console-measures).

### Top stories

The **Top stories** section follows **Digest grouping** on Summaries with three
browser-drawn panels backed by `selection-runs` and `selected-top-stories`:

- **Top stories selected and multi-outlet recall** (`top-stories-coverage`,
  full width) plots settled daily lead counts, selected multi-outlet leads and
  eligible multi-outlet clusters against the configured `ui.leading_min`
  threshold. Each UTC date settles to its newest `digest_revision` (tie-breaking
  on `run_id` descending), while preserving intraday earlier-revision blackout
  and legacy-fallback counts in the standing readout. Zero-lead blackouts plot
  at zero rather than disappearing as gaps.
- **Why top stories won** (`top-stories-reasons`, half width) stacks daily
  selected leads by closed `reason_kind` in fixed bottom-to-top order with
  `desk-fallback` neutral on top, paired with a window lead-median summary of
  the score, its five terms, freshness, age and yesterday share. Cross-ledger truth comes
  from `selection-runs`: a zero-lead blackout draws at zero, while missing or
  incomplete `selected-top-stories` rows for a positive run leave a gap and
  print a partial-record note.
- **Candidate omissions and cap tax** (`top-stories-cuts`, half width) ranks
  pooled API counts across the twelve closed `omitted_*` rules with stage tags,
  lists zero-cut rules in the tail, and summarizes diversity cap tax and cutoff
  score margins above the list. Legacy-fallback runs stay excluded from per-rule
  omission counts so absent API fields are never reported as zero.

Score, term, cutoff and blocked-score figures read only rows scored from 0 to 1,
so they never mix with the unbounded sums recorded before. Counts and reasons
read every row.

## Judgement draws the nightly Judge record

The **Guardrails** tab is described on [its own page](what-the-guardrails-tab-draws.md)
and the **Topics** tab on [its own](what-the-topics-tab-draws.md); this section
covers the **Content similarity** tab.

Optional trial charts keep their own reserved waiting frames after their read
starts. A deferred chart does not make the route busy. The saved eligible-pair
histogram stays visible while its independently checked reference is pending;
the reference reports preparation only while its asynchronous check is active.

The holdout labels remain available as `holdout-pairs` in Data explorer.
Judgement does not read them or the digest payloads.

Under **Judge: Content Similarity**, one UTC digest picker leads the
full-width panels. Missing readings are named at the chart; the shared
**Data sources** disclosure lists the dates actually read and
any gaps the reader found. The nightly Council record does not change what is merged:

- `judge-coverage` draws pairs drawn and returned. Agreed YES or NO, other
  returns and pairs that did not return are separate parts of the draw. The
  selected digest also names usable answers and what the reporting runners saw.
- `judge-cutoff-trend` plots precision, recall and hard-decision Brier at each
  run's saved reporting cutoff, alongside average precision across cutoffs.
  The readout names the cutoff and the number of agreed YES or NO pairs.
- `judge-calibration-trend` plots prior-fit and baseline probability Brier
  together, with expected calibration error on its own plot. The readout names
  the number of new agreed pairs evaluated. Unavailable calibration leaves a
  gap with the recorded reason, not a zero. The same smooth traces keep teal
  for the prior fit, copper for the baseline and blue for calibration error.
  Calibration and daily coverage tint the held date behind the marks instead
  of outlining it; inspection and the standing readout are unchanged.
- `judge-score-ranges` puts agreement at the reporting cutoff and upper draw
  bound before the detailed counts in each drawn range. Both cutoffs are
  comparisons against the judge's agreed answers, not merge lines. One stacked
  column per score range shows agreed YES, agreed NO, other returns and pairs
  that did not return, with the drawn total printed above it. Gaps between
  ranges say **Not drawn**, not zero. When the labels or stacks cannot fit,
  compact rows keep the same counts and YES share among agreed YES/NO answers.
- `pair-score-drift` compares the eligible pairs score pool with its saved baseline.
  Labeled neutral, amber and red background bands use the route's two PSI
  guides, inclusive at both ends of Moderate. The value axis leaves room above
  the high guide without clipping larger readings; narrow charts list the
  labels below. A gap breaks the line. The bands are rules of thumb and do not
  send alerts or change a job.

Below the charts, **Selected digest details** identifies the Council run and
attempt when recorded. It shows the known-answer check and prior-fit
calibration apart from drift, so neither implies a PSI reading.

The trends share the selected UTC digest with the score ranges and details.
Arrow keys inspect; Enter, click, tap or the date control changes the selection. The
selected preset ends at the newest eligible `threshold-history` digest date,
including the provisional tail, independently of Summaries' grouping record.
The [panel door](how-the-query-door-answers-a-panel.md) reads named columns from
staged packs, recent archive packs and live snapshots. For each digest it keeps
the newest Council run and then the highest attempt. One selected-date query opens
only that exact reading. The date selection stays put while it fits the window.
A packed period's end is not a run date. Legacy nulls,
unavailable measurements and dates not yet published are distinct from a
measured zero. Useful partial evidence stays visible.

**Drawn pair scores** uses the selected attempt's saved `slice_outcomes`, not
returns from the pair ledger, the eligible pool, or replay. Bar labels are
exact counts. The zero-based value axis shows share of all draws per 0.01 of
similarity score. Heights account for the actual saved interval widths, so
equal counts have equal area within a linear section. All draws, including
unreturned pairs, remain in the denominator. The lower tail stays in the plot
with its exact count and share. `judge_draw_tail_share` compresses a wide
lower tail when it fits; a visible break warns against comparing areas across
the two scales.

The thin dashed step shows the newest saved attempt for the immediately preceding
UTC digest, even outside the displayed date window. Both days use their own
draw totals on a common value scale. If the grids differ, the trace and readout
compare only sums of whole bins at shared edges; today's bars keep their saved
intervals. A missing, zero-draw or incomparable prior attempt names the reason
and leaves today's bars usable. A shift describes the sampled draw, not a change
in the scoring rule or in the eligible score pool.

The lower tail and lower band are red (NO), the coarse middle is yellow
(UNCLEAR), the upper band shades from red to green with score, and high-score
checks are striped green (YES). These colors show the answer each band is
expected to give, not what the judge said. Brackets anchor the saved band
extents.
The solid guide marks the current **Assembly merge floor**, read from committed
config rather than the selected digest. If the floor falls inside the lower
tail, the plot draws the guide on that part of the axis. The dotted lower
guide marks the saved grid center. A separate dashed guide marks a different
saved upper sampling center. Older attempts draw their recorded historical
thresholds but do not infer new band extents around the current floor. A
missing or unverifiable sample shows a reason instead of bars. Learned bounds
and reporting cutoffs remain in their separate views; eligible-pool drift stays
independent.

The digest control shows the selected reading's recorded judge model. The
coverage, cutoff agreement and calibration timelines use the shared change
divider and readout on the first displayed UTC digest with a different recorded model.
It compares successive known identities from the newest attempt for each
digest. Missing identities, the first known reading and configuration edits
alone do not create a marker. A divider is where the change was observed in
the data, not a deployment time. Incoming score drift is measured before
judging, so it does not carry this divider.

The cutoff and calibration trends extend the existing bounded
`threshold-history` read; neither reads `pair-verdicts` or recalculates a
measurement in the browser. Data explorer can query the packed and live `pair-verdicts` and
`threshold-history` rows, including metrics not drawn here. See the [nightly judge
flow](how-the-content-similarity-judge-follows-its-thresholds.md#what-threshold-history-stores)
for how those readings are produced.

### Content Similarity visual trial

The `judge_visual_trial_enabled` switch in `config/console/judgement.json`
adds the following views under the same UTC digest selection. It does not
change the published grouping, Council, data contracts, or the PSI trend.
Turning it off restores the standard views and skips the trial's queries.
Remove trial-only views and reads after the usage review unless chosen to stay.

- **Pairs drawn and returned:** The daily coverage bars distinguish agreed YES
  (green), agreed UNCLEAR (warm amber) and agreed NO (red). These name answers,
  not success or failure, and hold across the judge charts and plot presets.
  Split answers are slate because neither answer was agreed; refused,
  unclassified and missing returns keep their neutral
  fills. Every judge chart, legend and table reads in one order: agreed YES,
  agreed UNCLEAR, split, agreed NO, refused, then unclassified and no return.
  The coverage stack reads that order from the top. The coverage and interval
  charts share one exact-attempt draw projection. The panel explains the [judge's three
  answers and two story orders](how-the-content-similarity-judge-follows-its-thresholds.md#how-the-judge-reads-a-pair).
- **Answers by score range:** Each horizontal stack is 100% of the original
  draw in that band, with its exact draw count beside it. Agreed YES,
  UNCLEAR, split, NO, refused and unreturned are disjoint. An unsampled gap has
  no stack. The **draw ranges and bounds by date** plot draws each actual saved
  interval as a filled bar in the verdict colors. Its height is the interval
  and its width is pairs per 0.01 of score, so equal counts keep equal area
  within one scale; a sparse interval keeps a visible sliver. The
  stepped lines show sampling references; open diamonds mark changes to the learned bounds after
  review, even when the applied sampling references are different. The
  signed scale keeps every interval, compressing only the lower tail, below
  every sampled band and bound, into the configured `judge_visual_trial_context_share`
  of the plot when that expands the range of interest. A scale mark labels
  that transition. Exact slice counts and fit support are compact tables.
- **Verdict and entropy heatmaps:** Date and fixed score band locate
  separate agreed YES, UNCLEAR, split and NO percentages over all recorded
  pair rows. Each percentage scale runs from blank at 0% to the full outcome
  color at 100%. A score band no pair reached in the shown dates is left out.
  Entropy instead uses only two valid orders per pair and groups split with
  agreed UNCLEAR. One populated group gives zero bits; equal thirds give
  `log2(3)` bits. Its scale runs through three colors no answer uses, from
  `judge_entropy_low` (0 bits) through `judge_entropy_middle` to
  `judge_entropy_high` (an even mix), so a cell never reads as an answer: the
  scale measures how mixed the answers were, not which answer or how accurate.
  Show support and distinguish zero from no evidence.
  Changes in the mix or in recorded settings are not proof of judge drift.
  Negative scores occupy an underflow band in these heatmaps.
- **Score zone matrix and precision vs recall:** The matrix crosses agreed
  judge outcomes and split answers with the three pipeline score zones from
  the saved draw bounds. It excludes refusals and prints counts
  and row shares. A cell's fill is its share of the row at full strength, and
  the count keeps its own ground so it stays readable. The scatter is for one selected digest, not a time trend.
  It uses equally scored agreed YES/NO pairs together, and marks the lower
  and upper draw bounds, reporting cutoff and saved 90% recall point with
  filled shapes. Neither view measures accuracy against human labels.
- **Canaries:** One timeline per saved expected answer (YES, UNCLEAR, NO) that
  a night in view used. Each aligns a blue 0%-100% match line above daily blocks
  in the verdict colors.
  Each block uses that digest attempt's saved expected pairs as its denominator
  and stacks agreed YES, UNCLEAR and NO from the top, then changed, invalid and
  missing replies in separate bands. Both replies must match the saved answer to
  count as a match. Invalid or missing replies yield open points outside the
  connected line, not ordinary zeroes. A missing saved key leaves a gap. The line
  connects only adjacent complete digests with the same recorded canary-set
  version; dashed dividers mark version changes. Selected-day details show
  the counts and each pair's expected, original and reversed answers. Counts
  and kappa use the saved agent-labelled key, not human truth. The existing
  bounded threshold-history projection supplies the evidence without a
  separate canary read.

The trial reads named columns through the same live-aware panel door.
The heavier pair projection starts near the view, is capped at the configured
default window, and is shared by the heatmaps and selected-day score
comparisons. A selected date outside its cap may read just that date.
Every pair must match the selected aggregate's date, run and attempt. If the
matching verdicts have not arrived, an earlier run or attempt is not a substitute.
Pair analytics cannot infer missing draw counts. The PSI trend still compares
the eligible score pool before sampling with its saved baseline.

## Design rationale

One chart library is enough once each route draws through native components.
Retain shared arithmetic and types where a real component imports them; remove
engine options and file readers whose last production caller has gone. A
column's ownership must move to its live query or native reader, never to a
deleted facade. Unread persisted cells stay explicitly named rather than being
silently dropped. Shared knobs follow the same production-reader audit, as
[appearance configuration](../../concepts/config/appearance.md#console-surface)
defines. This changes neither native ledger shapes nor private publication.

The host registry distinguishes recorded metadata from cells selected by a live
console query. The daily shard rate uses `shard_item_count` to exclude
incomplete workers. Item columns no query reads are listed in
`UNREAD_ITEM_HEALTH_COLUMNS`. A column list, normalization or unused counter field is not
an answer that reads a cell. Schema versions,
writers and historical normalizers do not change for an ownership-only edit.

Judgement's standard nightly panels read the filed aggregate. The separate
visual trial uses bounded pair projections only where per-pair scores or
both verdicts are needed; it never replaces the filed draw totals.
Grouping observations are independent of the nightly draw and its bounds.

Judgement's score ranges are ordered categories, not a continuous score axis.
a line would imply readings between differently sized slices. The default
count scale preserves sample size in the bar length; the trial's percentage
scale preserves it as a count beside each bar.

| Alternative | Why not |
| --- | --- |
| Prerender new panels or calculate their telemetry in a server loader | Conflicts with browser-owned loading and drawing in Telemetry Intent |
| Give every panel its own data reader or drawing conventions | Creates competing meanings and duplicates the work needed to change a shared contract |
| Pick fallback server widths per chart | New charts measure their browser container; a guessed build-time width is not their layout |
| Rename paths whenever display labels change | Breaks bookmarks without changing the question a route answers |
| Treat a missing record as a zero or as agreement | Claims a result that was never measured |
| Redraw the retired line panels on the new ledgers | Describes a threshold the site does not apply, and the Data explorer already answers questions about the new ledgers |

## See also

- [../../concepts/telemetry-intent.md](../../concepts/telemetry-intent.md) - the intended data and rendering model.
- [../../concepts/ui-shell.md](../../concepts/ui-shell.md) - the shared frame, page states and rendering policy.
- [../../concepts/console-design.md](../../concepts/console-design.md) - presentation requirements for operators.
- [console-charts.md](console-charts.md) - the shared chart rules.
- [frontend.md](frontend.md) - the reader-facing site alongside the console.
- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - selected checks and browser verification.
