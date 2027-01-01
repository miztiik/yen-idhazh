# What the page is drawn from

**Last Updated**: 2026-12-29

Every knob a reader's page or an operator's console is drawn from: the file that
owns them, the rule that decides which file owns a key when two name it, the
bounds that make a layout number safe to edit, and the numbers the day page, the
archive and the console read. What a knob is, and what is not one, is
[../config.md](../config.md).

## `config/appearance.json` - the published surface's own file

Split off `config/idhazh.json` on 2026-08-29 on the same argument the source model was split on, one surface later: curating a reading surface and pinning a decode temperature have different review cadences, and one file meant every appearance edit touched the file that holds the sampler seed.

Its blocks:

| Block | What it tunes |
| --- | --- |
| `digest` | The day page. Formerly `idhazh.json`'s `ui` block, unchanged in shape. |
| `console` | The operator viewport. Formerly `idhazh.json`'s `console` block. |
| `console_style` | Console-only colors, type, rail, controls, panel spacing, elevation and chart strokes. |
| `assist` | On-device archive search. Formerly `idhazh.json`'s `assist` block. |
| `frame` | The frame maximums, the reading measure, the gutter range, and the three breakpoints. |
| `theme` | Whether gradients, elevation and the display face are drawn, and how strongly a panel takes a tint. |
| `chart` | Console chart dimensions, readout width, tick density, sparkline height, additive hover tooltips, console category palette and bounded story geometry. `hover_readout` switches only console tooltips; standing, keyboard and touch readings remain usable. |
| `story_comparison_colors` | Light and dark fills for ordinary reader comparisons and for bars on either side of zero. It does not change category colours or the Console. |
| `reader_palette` | Light and dark curated sentiment and opposing stance-pair pill tones plus procedural OKLCH ramp parameters for desk/lens labels and source monograms. |
| `icons` | Icon size, whether an icon takes the hue of what it means, and whether a topic carries a mark. |
| `motion` | The two durations, and one switch. `prefers-reduced-motion` sits above the switch and is deliberately not configurable. |

The contract is `packages/common-contracts/src/schemas/config-files/appearance-config.schema.ts`. `app-config.schema.ts` keeps partial copies of the three moved blocks, and the frontend loader merges three layers - defaults, then the legacy block, then the new file - so a checkout that has not been migrated resolves to exactly what it resolved to before (`CLAUDE.md` section 10). The legacy block is a middle layer rather than a discarded one so a partly migrated file cannot snap a knob back to a default nobody chose.

**One definition, two exposure points.** `ui-knobs.schema.ts`, `console-knobs.schema.ts` and `assist-knobs.schema.ts`, beside that schema, declare the knobs once, and both the appearance schema and the pipeline schema build their blocks from them. A new knob is declared there, named in `config/appearance.json` and added to the Python copy in `backend/idhazh/contracts/`, which the encoder study's loader reads and which refuses a key it does not know. Each schema it moves takes a `version` stamp and a `changelog` entry.

### Every key has one maintainer, and the maintainer is whoever draws it

The merge runs one way: `config/appearance.json` is the last layer, so it wins. Let a knob the legacy `ui`, `console` or `assist` block still carries differ from the appearance file and the loser is silent - a knob edited in the file somebody happened to open does nothing, and nothing says why. Tune a knob in the file that owns it.

Six keys were settled that way, and the rule is the same each time: **the file that owns a key is the file whose readers read it.** `digest.visual_side` on 2026-09-05, then the last five later the same day:

| Key | Was | Maintainer now | Why |
| --- | --- | --- | --- |
| `console.chart_height` | 180 here, 220 there | `config/appearance.json` | Every reader is a console page. Nothing under `backend/idhazh/` reads it |
| `console.chart_width` | 600 here, 760 there | `config/appearance.json` | Same |
| `assist.recall_min` | 0.68 here, 0.61 there | deleted 2026-10-03 | The one reader was the retrieval gate, and no test gates search quality now ([../search-quality.md](../search-quality.md)) |
| `assist.max_tokens` | 256 in both | `config/idhazh.json` | The one reader is the encoder. The keep-list stopped the page receiving it, which left the appearance copy with no reader at all |
| `assist.min_readable_letter_share` | 0.5 in both | `config/idhazh.json` | Same |

Two contract defaults moved with them: `console.chart_height` 180 -> 220 and `console.chart_width` 600 -> 760. Those are the numbers `chart.height_px` and `chart.width_px` already carried - the pair was raised when the frame widened - so a fresh clone with no `config/` had been drawing a console chart at a size no console page uses. Every value legal before is legal now, so no read-side migration is owed, and a `config/idhazh.json` written before today still declares the two sizes and still wins over the new defaults through the middle merge layer.

The appearance file declares the browser's assist controls: `similarity_floor`,
`result_limit`, `archive_search_months`, `search_months` and `search_min_days`.
Encoder inputs and asset settings remain in the pipeline configuration.
`archive_search_months` defaults to `-1`, covering all registered months inside
the requested UTC dates. A positive value selects that many newest eligible
months. Day-page coverage remains separate.

**Two more of the block are the pipeline's, and only the pipeline file declares them now.** The writer passes `max_tokens` to the [job-local search encoder](../../architecture/text-encoder.md#the-search-encoder) and uses `min_readable_letter_share` to decide which items merit a vector. They sat in the appearance file as well as the pipeline one, with the same values, which was tolerated - and the tolerance was correct while the page received them, because the appearance file was the last merge layer. It stopped being correct the moment the keep-list landed: from then on the browser was handed neither, so the appearance copies were read by nothing, which is where `assist.recall_min` had been an hour earlier. Both were deleted on 2026-09-05 for that reason. Until that keep-list all four of the pipeline's knobs were merged straight into the prerendered `/archive/` document, because `assistConfig` returned the raw merge. It now keeps exactly what `AssistConfig` declares. A keep-list rather than a strip-list: a strip-list has to be extended every time a knob lands in the block and ships it to readers in silence when somebody forgets, while a keep-list's own failure - a browser knob added to the file and not to the interface - is refused by the compiler at the component that reads it. Measured on a real build, 2026-09-05: `frontend/build/archive/index.html` went from 18,659 to 18,567 bytes, so the four knobs were 92 bytes on every load of that page.

**Five more are the build's, and neither file's readers are in a tab.** `model_base_url`, `model_cdn_origins`, `model_revision`, `model_digests` and `model_fetch_deadline_ms` are the encoder's failover leg, read by `vite.config.ts` and `svelte.config.js` through `frontend/asset-base.js`. The pipeline file declares them and the appearance file declares none of them, for the same reason as the two above: nothing the published surface is drawn from reads any of them. One of them is roughly 600 bytes of hex, so the keep-list matters more than it did - declared in `AssistConfig` on the frontend they would ride in the prerendered `/archive/` document and its `__data.json` twin, against a ceiling of 7,553 gzipped bytes, for a value no component reads.

**A mirror pinned to the default is only right where a fallback is what it pins.** The browser needs a token cap of its own and holds a hardcoded 256 in `frontend/src/lib/assist/loader.ts`. That copy stays, because `loader.ts` runs in a tab and cannot open `config/idhazh.json`; putting the cap back on the page would undo the 92 bytes the keep-list just took off it. `frontend/tests/assist-guard.spec.ts` compares the literal against the committed `assist.max_tokens`, the cap the digest hands the search encoder, and not against the contract default. An earlier check compared the default while the runner truncated at the committed knob: set `assist.max_tokens` to 384 in `config/idhazh.json`, leave `loader.ts` alone, and it stayed green, with the runner reading 384 tokens of every item and a tab reading 256 of the query. Nothing else would have caught it - no error, no 404, just worse search results.

The rule the two shapes of mirror follow:

| The frontend copy is | Pin it to | Because |
| --- | --- | --- |
| a fallback, with `config/` merged over it | the contract default | The default is the number that fallback resolves to on a clone with no `config/`, which is the only time it is read |
| the only value that runtime has | the committed knob | Nothing merges over it, so it has to equal what the runner actually ran with |

`ARCHIVE_RECENT_DAYS`, `payload_slow_ms` and `visual_side` are the first shape and pin to the default, correctly. `MAX_TOKENS` is the second shape and was pinned to the default by copying its neighbours. A check of whether the cap covers the ordinary item has to read the committed knob too, because only the cap that ships can answer it.

**Nothing compares the two files.** A check of committed values across two config files fails on any tune of one of them, and what it guarded - an edit made to the losing copy, which does nothing - is settled by the merge order above, where the appearance file wins.

**A mirror test has to hold the pair that decides the picture.** An earlier console chart size check compared the contract default against `config/idhazh.json` and then against the frontend's own fallback constant. All three were 600 and the console drew at 760, so the gate was green over three copies of a number nothing drew with - which is worse than no gate, because it reads as coverage. `frontend/tests/appearance-config.spec.ts` now starts from what `config/appearance.json` declares, because that is the last merge layer and therefore what the console uses, and requires the frontend fallback to be that same number.

### Why a frame width is a knob, despite the objection to one

The objection was that a config able to set the frame to 300px would need a code change to still look right. That is true of an unvalidated number and false of a validated one. **`frame.reading_max_px` cannot be set below 960 or above 1600; `measure_ch` cannot leave 52 to 80; `breakpoints_px` must be exactly three ascending, distinct widths; and a numeric `console_max_px` may not be narrower than `reading_max_px`.** A validator refuses a document that breaks any of them, so no reachable value breaks the design. The contract is the answer to the objection rather than a refusal of the knob, and `tools/check-config/test/refuses-appearance-config.test.ts` asserts that each of the four is refused.

One cross-block rule keeps the initial coordinate frame within the shared shell:
`chart.width_px` may not exceed a numeric `frame.console_max_px`. Null is the
default and means the console fills the window with configured gutters.
Previously written numeric caps retain their meaning and bounds, so old
appearance documents still read without migration. Native charts measure
their actual browser container and redraw when it changes. This retained width
validation does not imply that a server still prerenders chart values or SVG.

Two knobs in that block decide what a chart's axis and its readout look like, and both exist because a number written into a component is a number nobody can move. **`chart.tick_density` is the most date labels an x axis may carry** - a ceiling and never a target, because the axis then measures those labels against the room the plot actually has and drops more of them until none touch. So a month of columns gets six dates on a desktop rather than one span string, three on a phone rather than six overlapping ones, and a column whose date was dropped keeps its tick mark. **`chart.readout_max_share` is the widest the readout strip under a plot may be, as a share of that plot** - 1, the whole plot, bounded above 0 and at or below 1. The strip sits below the plot, so no value here can cover a mark, and its entries lie side by side and wrap only when the next one does not fit. It was 0.33 until 2026-09-28, which left 119px of a 394px phone plot and stacked every entry on a line of its own; the floating box before that was measured on 2026-08-29 at 88 to 121px over a 220px plot, which is 40 to 55 percent of the chart it was explaining.

`chart.story_geometry` is separate from the console's `chart.width_px` and
`chart.height_px`: each story chart measures the space its card gives it.
`row_height_px`, padding, label gaps, mark sizes, the histogram's figure gutter,
the slope's labelled-column bands, and the line's axis margins and stroke width
tune that shared browser drawing. Horizontal comparisons measure their value
column and align category labels to their own marks;
`dot_category_label_share` no longer controls that placement.
`line_series_dash_arrays` gives each ordered line
series a distinct stroke pattern; the same pattern appears in its legend, so
series remain distinguishable without relying on colour.
`mark_outline_width_px` sets the outline used to distinguish chart marks without
relying on colour alone. The native contract bounds each setting, and the typed
build-time UI projection passes only these values to the reader.

`story_comparison_colors` sets `measure`, `above_zero` and `below_zero` for
each theme. Edit six-digit hex fills here; the two sign fills must differ.
Older configs and partial overrides inherit the missing defaults. The
validated build emits the fills into the stylesheet, not the digest data.
The [story drawing rules](../../architecture/publishing/how-a-story-chart-is-drawn-and-what-refuses-one.md#design-rationale)
decide which role a mark takes.

`reader_palette` owns reading-card pill, label, and source-mark colors for both
themes in `packages/common-contracts/src/schemas/config-files/reader-palette.schema.ts`. Sentiment roles
(`positive`, `negative`, `neutral`) and opposing `stance_pairs` are curated
lowercase six-digit hex triplets (`bg`, `text`, `border`), validated to stay
distinct across opposing poles and separate from the confidence ramp. Open-ended
`label_ramp` (desks and lenses) and `source_ramp` (source monograms) declare
perceptual OKLCH geometry (`count`, `hue_start_deg`, `hue_step_deg`, ground and
ink lightness/chroma, and minimum surface and text contrast floors) so
`frontend/scripts/build-frame-css.mjs` generates readable, theme-tuned CSS
tokens into `frame.generated.css` at build time without hardcoded hex lists.
Both themes must declare equal slot counts so flipping themes never leaves a
half-declared token. Older appearance files without `reader_palette` inherit
declared defaults.

## Console surface

`console_style` is owned only by the appearance file, not by `idhazh.json` or
the console knobs. Its native schema is
`packages/common-contracts/src/schemas/config-files/console-style.schema.ts`; the small frontend copy is
`frontend/src/lib/console/console-style.ts`. Binding tests hold fields, defaults
and font/line-cap vocabularies together.

Missing blocks and leaves use their role's native defaults, including old
appearance documents with no style block. Arrays replace whole. Explicit null
is valid only for `chart.grid_dash_px`. Unknown keys, non-finite numbers,
numeric strings and booleans in numeric fields are refused.

Colors are lowercase six-digit hex. Each theme has eight distinct categorical
entries, separate from confidence and movement colors. Font choices use the
`inter`, `system-sans`, `system-mono` and `system-serif` stacks; no font is fetched.
Console headings default to `inter` at weight `400` in a monotonic scale across
`page_title` (H1: `1.75rem` / `2.15rem`), `group_title` (H2: `1.25rem` / `1.6rem`),
`panel_title` (H3: `1.0625rem` / `1.4rem`), and `subpanel_title` (H4: `0.9375rem`
/ `1.3rem`). `chart_title` and `chart_description` default to `inter`, with
`chart_title` aligned to `panel_title` so chart headings stay below page and
group headings. Older appearance files omitting `group_title` or `subpanel_title`
inherit these declared defaults.
The Summaries input-cut stack uses `chart_input_cut_feeds` in rank order;
its compression meter reverses the thermal stops so more compression is blue.
`chart_segment_fills` holds five fills for the named segments of a stacked bar.
The Voices article-kind stack takes one per kind in `config/taxonomy.json` order,
so a kind keeps its colour whichever is largest. The top-publishers stack takes
them in rank order, so `top_voices` in `config/console/voices.json` can be at
most five.
Type size, leading, weight and tracking are validated together. Layout, radii,
shadow and stroke bounds are declared by the native fields. Primary controls
retain their touch-target floor.

`frontend/scripts/build-frame-css.mjs` validates the appearance document against
`frameCssInputSchema` and `validateResolvedFrameCss` in
`frontend/scripts/validate-frame-css.ts`, then emits `frame.generated.css`. Its callable
renderer also accepts validated in-memory inputs. `:root` declares
`--font-wordmark` alongside `--font-display`, and the operator selector covers
the root canvas and shared header before paint without overriding
`--font-wordmark`, rebinding dependent series aliases inside that scope.
Reader/base token values are unchanged. Display-face, elevation and motion
switches retain their existing fallbacks.

Shared console knobs stay in `config/appearance.json`. Each route owns its panel
order, judged ids, route-only numeric knobs and headline directions in `config/console/<route>.json`.
The route ids are declared by the browser Console destination inventory. The
route id is a file name, not the label an operator sees. Operations mark colors (`operation_written`, `operation_partial`,
`operation_deferred`, `operation_limit`, `operation_failed`, `operation_no_run`)
are separate light and dark `console_style.colors` values; they do not change
confidence or category colors, while `operation_recovered` binds to categorical
slot 6 for inline recovery marks. `chart_crosshair` supplies the theme-adaptive
botanical green vertical guide (`--chart-crosshair`) and centralized pinned
column band (`--pin-band-color`, `--pin-band-fill`, `--pin-band-hover-fill`,
`--pin-band-side`) shared across SVG charts (`ChartCrosshair.svelte`) and HTML
day horizons and tile grids.
`chart_stage_extract`, `chart_type_proposed` and the `chart_run_*` colors are
explicit theme values, independent of positional slots, generic publication
and confidence colors. `chart_run_published` supplies the three publication
bar charts on Pipelines and defaults to the same clear blue as `chart_measure`.
Older appearance files use these defaults when the roles are absent and
retain any explicit color overrides.
Judgement's draw histogram uses `judge_draw_lower`, `judge_draw_middle` and
`judge_draw_upper` in each `console_style.colors` theme. They default to the
NO, UNCLEAR and YES colors and show what each sampling band is expected to
return, not verdicts. The lower tail and band use the first, the coarse middle
the second, the upper band shades from the first to the third with score, and
high-score checks use the third with the panel surface as a stripe. Older
settings inherit these roles without changing the categorical palette or the
reader surface.
`judge_draw_tail_share` in `config/console/judgement.json` gives a wide lower
tail its share of the plot, excluding the axis break. If there is no room
for compression or the knob is absent, the score axis is linear.
`judge_baseline_brier` supplies the copper baseline. `judge_psi_quiet`,
`judge_psi_moderate` and `judge_psi_significant` tint the three labeled
drift bands in each theme. These fills do not change the measured blue line,
the PSI thresholds, or the colors assigned to judge answers.
The judge outcome charts use the existing green and red status fills for YES
and NO, `judge_unclear` for warm amber, and `judge_split` for slate. These
roles do not change the generic status or category colors.
`judge_entropy_low`, `judge_entropy_middle` and `judge_entropy_high` shade the
answer entropy heatmap from agreement to an even mix, in indigo, violet and
pink so no cell reads as an answer.
Hardware's Thermal Ramp uses evenly spaced stops: `chart_thermal_ice`,
`chart_thermal_blue`, `chart_thermal_violet`, `chart_thermal_yellow`,
`chart_run_warning`, and `chart_run_failed`, in that order in each theme.
The ramp encodes a measured share, not a run outcome. The summary prompt
slot guide uses `chart_context_limit`; the remaining-room line and other
held RAM share `chart_run_planned`. Older configs discard the retired
memory and room palettes and inherit the new defaults.

`console_style.typography.heading_face` selects a shared console heading
face and defaults to `inter`. Body and data keep their separate configured
roles; `system-serif` remains valid in the schema for older configs.
Hardware token and CPU phase comparisons share `chart_hardware_read` and
`chart_hardware_written`. Cached prompt tokens retain their own plum paint.
`chart_timing_faster` and `chart_timing_slower` apply only to the writing and
checking bubbles. These roles do not change when the categorical palette changes.

The source-doubt ranking and its `console.doubt_rows` limit are removed.
Both native config families discard that one legacy key on read and never
serialize it again. Other unknown console keys still fail validation.

Each route file has these keys. Only `polarity` is optional:

| Key | What it declares |
| --- | --- |
| `panel_groups` | Groups in page order, each with `id`, `title` and `panels`. Group ids are unique within the route. A panel id occurs only once across all routes. Titles are either all empty or all nonempty on one route. |
| `judged` | Unique ids of panels this route draws and the sufficiency gates judge. An empty list opts in no panels. |
| `knobs` | Route-only finite numbers. A missing requested key fails by file and key name; code supplies no fallback. |
| `polarity` | Which way is good for each headline measure: `lower-is-better`, `higher-is-better` or `no-agreed-direction`. Any other value, or a requested key that is missing, fails by file and key name. |

The frontend config loader refuses unknown route names, missing route files,
missing or unknown top-level keys, repeated ids and judged ids the route does not
draw. These are repository-authored config files, not persisted telemetry, so
their parser owns the validation; no second model restates it.
`console.panel_groups` and `console.judged_panel_ids` are removed from the shared
appearance block. Named groups on Pipelines, Summaries and Hardware
supply the existing rail links and matching `PanelGroup` anchors.
Grouping does not change panel ids, their order or judged membership. Judgement,
the Data explorer, Operations and Voices keep untitled groups.
Summaries' `input_cut_example_limit` sets how many of the largest recorded cuts
an inspected UTC day can list (one to five).

`frontend/src/lib/server/config.ts` reads the named route files through
`routeConsolesFrom` and exposes `routeConsoles()`. Vite supplies one build-time
value, `__CONSOLE__`, with `{ shared: consoleConfig(), routes: routeConsoles() }`.
`frontend/src/app.d.ts` declares its `ConsoleDefine` type. Only
`frontend/src/lib/console/route-console.ts` reads that value in function bodies;
its relative imports also let Vite load the parser before the value exists.

Console route files use `consoleKnobs()` for shared values, `routeConsole(route)`
for panel order and judged ids, `routeKnobs(route, keys)` for required
route-only numbers and `routePolarity(route, keys)` for headline directions. Only the server config loader and files under
`frontend/src/routes/console/` import that module. Shared components receive
values as props instead. Parser tests import the server config loader, not
`route-console` directly. The shared layout uses the active route's groups for
jump links, including routes with no server load. Existing page loads lose their
config payloads as those pages move to the build-time value.

The shared console knobs are:

- `console.default_window_days`
- `console.window_presets`
- `console.today_anchor`
- `console.min_window_days`
- `console.max_window_days`
- `console.min_attempts_for_rate`
- `console.chart_height`
- `console.failure_list_max`
- `console.source_rows`
- `console.feed_rows`
- `console.completeness_grace_days`
- `console.explorer_chrome`
- `console.explorer_readout_lines`: status-bar line reservations for the Data explorer, narrow to wide. Default `[4, 3, 4, 3]`.
- `console.explorer_role_slots_per_line`: the most role pills one line of the Data explorer's Chart tab holds, narrow to wide, by the same four bands. Default `[1, 2, 3, 4]`.
- `console.explorer_chart_note_lines`: the lines one note under the Data explorer's chart reserves, narrow to wide, by the same four bands. Default `[2, 2, 1, 1]`: below 1024 px a note can wrap, and from 1024 px one sentence fits one line. Each value is at least 1.
- `console.explorer_notice_ms`
- `console.explorer_row_page`
- `console.explorer_max_rows`
- `console.explorer_max_fetch_bytes`
- `console.explorer_query_max_chars`
- `console.explorer_link_max_bytes`
- `console.explorer_editor_lines_shown`
- `console.explorer_strip_shown`
- `console.explorer_cell_max_ch`
- `console.explorer_bar_spread_share`
- `console.explorer_counter_from_share`
- `console.explorer_examples`
- `console.machine_colour_stops`
- `console.machine_colour_floor_share`
- `console.absent_hatch_degrees`
- `console.fleet_dot_max_px`
- `console.show_panel_query`: whether panels offer the DuckDB Query button; `false` leaves its code out of the built site. Default `true`.

The default window is a viewport; it never deletes rows. The mounted Console
starts with the configured preset, and an operator can widen it to include
more days. [The window contract](../../architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md)
owns the lifetime and exceptions. `failure_list_max` is
the same idea one level down: the identity-free failure reasons show a page
at a time and offers the rest, so the charts above it stay reachable.
`source_rows` bounds Voices' source census, ranking discount,
truncation and retirement lists. `feed_rows` bounds the failed-feed list.
These knobs do not imply a source or article identity in the failure-mix query.

`today_anchor` (`right`) places the site's newest published day in build-time
evidence windows: `right` makes it the last day, and `centre` puts it in the
middle. Native panel queries instead end on their common returned record reach,
never on the browser clock. Private build-time evidence keeps its published-day
anchor
([which-console-surfaces-follow-the-window-and-which-say-why-not.md](../../architecture/publishing/which-console-surfaces-follow-the-window-and-which-say-why-not.md#one-window-governs-the-page)).

The Data explorer route reads the `console.explorer_*` knobs. They bound the route chrome, the SQL editor, the row cap, the fetch ceiling, the length of a shared link, the fixed status-bar lines, the notice lifetime and the example questions. `console.explorer_chrome` lets the route ask the layout for compact workbench chrome without the layout reading a route name. `console.explorer_link_max_bytes` is the most bytes a link's path and query may hold and still carry the question; a longer link carries the ledgers and the days only. It is 8,192, the longest request target GitHub Pages answered ([../../reference/benchmarks/address-length-on-pages.md](../../reference/benchmarks/address-length-on-pages.md)), so a host with another limit is one edit. No knob sets a region's size: the workbench fills the window, and each region takes its share of it, except that the result region never takes less than the room a chart `console.chart_height` tall needs with its figure, readout and comparison, so a window too short for that scrolls the page ([how-the-data-explorer-shares-the-window.md](../console-design/how-the-data-explorer-shares-the-window.md)). `console.explorer_role_slots_per_line` sets how many of the Chart tab's role pills share one line in each band: a line holds the smaller of the knob and the most roles any chart the page draws has. Flow has four roles, so the role row takes 4, 2, 2 and 1 lines from the narrowest band to the widest under the defaults, for every chosen chart. `console.explorer_chart_note_lines` sets the lines each note under the chart reserves in each band: the foot reserves that many for each note the answer can give, and no room when it can give none, so on most answers the plot has the whole room. `console.explorer_editor_lines_shown` is the fewest lines the SQL editor shows: below 1024 px the editor is exactly that tall, and from 1024 px it fills its share and never drops under it. A long question, a long note or many answer rows scroll inside their region instead of moving the page. `console.explorer_max_fetch_bytes` is 64 MiB. Measured 2026-10-04 on a local real build in Chromium with the CPU slowed 4x, on a shared i7-1265U laptop: a question fetching 9.9 MB (10,379,116 bytes, 138 files, six ledgers over 30 days) answered in 6,435 ms, 6,209 ms and 5,926 ms on the page clock; the wall times were 10,120 ms, 9,644 ms and 10,163 ms. No main-thread task passed 1 second - the three longest were 546 ms, 328 ms and 857 ms - so 64 MiB stands. The site holds only 22.5 MB today, so 64 MiB itself is untested until a ledger holds 90 days. The status bar prints the bytes the page keeper still holds, not the sum of every call's possible fetch cost, so a byte-range year file does not inflate the reload total.

`window_presets` is the list of spans the console's window control offers, and
one control sets the span for every section that follows it. Five presets rather
than a free number, because a wider window fetches a month file per month it
reaches back into - so every value is a distinct transfer cost, and the values
between these five cannot be told apart on the page. The narrowest is one day,
added 2026-09-06: it is the cheapest read the console can do, one month file and
the run that has just finished, and it is what an operator wants when a run has
gone wrong and the surrounding month is noise around it. `default_window_days`
must be one of them, or the page would open on a window its own control cannot
name, and every preset must sit between `min_window_days` and `max_window_days`.
All three rules are in the contract, so a config that breaks one fails the build
rather than the page.

`max_window_days` (366) is not a viewport clamp and lowering it makes no page
cheaper. **It is a retention floor**: the gardener refuses a month window shorter
than the months a window this wide can touch
(`services/gardener/src/check-reader-windows.ts`), so the number decides how far back
the month shards may not be deleted. Lower it and the pipeline is authorised to
delete shards the console can still ask for, and a deleted shard draws as a gap
that reads like a day the pipeline did nothing
([retention-ages.md](retention-ages.md#why-14-and-not-13)).

The preset control is the console's only shared span control. `pan_days`,
`zoom_factor` and `precision_axis_multiple` have no surviving reader and are
removed. `band_outlier_rows`
belonged only to the retired viewport. `plot_min_fill_share` belonged only to
the removed per-panel picture gate. All five are absent from the contract,
committed appearance file and full-knob fixtures. Unknown keys fail validation;
an old local copy must delete them rather than expect a value to take effect.

`min_attempts_for_rate` remains live for Model comparisons
and source shares, Hardware percentiles and Pipelines cost distributions. It is
not a floor on the native failure mix's failed-row/recorded-row share.

`completeness_grace_days` (1) is how many whole UTC days the day the console's
record was written may trail the reader's own UTC day before the sentence under
the tab strip stops saying how complete the record is and says how many days are
missing. One, because a run finishes at least once a day: a record from yesterday
is what a morning before the first run looks like, and one from the day before
that means a whole day passed with nothing recorded. It decides only when the
count is said, never what it counts - the count is the whole days between the
record's day and today, so zero is refused
([../../architecture/publishing/what-sits-above-every-console-route.md](../../architecture/publishing/what-sits-above-every-console-route.md#run-completion-and-record-reach-are-different-dates)).

Keep a shared knob when a real reader computes with it, not because a deleted
engine or a test object declares it. `min_window_days` still bounds the backend
preset validator; `max_window_days` also protects retention. Native charts still
read `chart_height` and `chart_width`. Data explorer reads `bandwidth_min_kinds`
for its paired scatter and receives the `explorer_*` settings through
`explorerConfig()`. Route-only `knobs` are a separate contract; a shared-knob
retirement does not remove them. Design review follows the
[representative-browser policy](../design-system.md#sufficiency-is-a-gate-not-a-taste),
not a plot-width quota or a panel-picture matrix.

The committed `chart.palette` is `categorical`. It uses
`console_style.colors.{light,dark}.categorical` for positional marks, including
Hardware's reported L3 groups. `piyg`, `spectral` and `sequential` (D3 Blues)
replace only the first seven positional colours. The same configured list
supplies the named chart and interface roles through one unremapped slot
mapping, even when a stock positional palette is selected. Explorer syntax,
column types and info tints therefore do not change with the plot palette.
`console_style.colors.{light,dark}.chart_measure` independently sets the clear
blue used by ordinary single-measure charts. Older files use the declared
default if they omit this role. Reader colours remain untouched.
`memory_room_guide_gib` in `config/console/machine.json` draws a dashed line at
that much RAM left; it is a guide, not a limit. `memory_plot_limit_gib` (16)
draws the runner capacity line, and sampled processes below
`memory_small_process_mib` (512) get their own scale. `memory_tightest_shards`
caps the selectable shard details, `serving_processor_limit` sets how many
processors start turned on in the serving comparison and `processor_limit_cores`
(4) draws the processor limit line. `panels_per_row` (1) sets how
many Hardware panels share a row on screens `1400px` and wider.
`line_plot_height_px` (240) and `line_plot_height_phone_px` (180, below `640px`)
set the height of Hardware line plots; bar charts keep `chart_height`.
`candle_min_slot_px` (7) is the narrowest a run's candle may be: By run, a
candle chart draws only as many newest runs as fit at that width.

The CSS producer uses D3 colour/interpolation and build-time Culori contrast
comparison to select readable shades of the stock colours for the existing
shared text/line roles. This is palette production, not a runtime correction
system, accessibility scanner or new audit gate. Six-digit roles use fixed
eight-bit sampling precision and the existing design-system text floor.
The eighth category token remains the configured neutral absence paint in both
themes; confidence and movement keep their separate roles. Accent, focus and
selection overrides remain direct configured values. Neutral surfaces, layout
and typography do not change.

The colour utilities are development/build dependencies. D3 supplies the actual
schemes; Culori supplies the contrast comparison D3 does not provide. Their
beneficiary is legible stock-palette console token production. The producer lives
under `frontend/scripts/` and is not imported by runtime routes.
These tools load through native asynchronous ESM only for a stock-palette choice;
callers await the completed CSS. Default and explicit
categorical CSS remain dependency-free for native contract readers; selecting a
stock scheme without its build tools fails rather than falling back.
`theme.gradient_enabled` controls the Console wordmark independently of the
plot palette. On uses the shared wordmark gradient; off uses the Console
accent. It never shades categorical chart marks or their swatches.

`machine_colour_stops`, `machine_colour_floor_share`, `fleet_top_kinds`,
`fleet_dot_max_px` and `absent_hatch_degrees` pass validation, but no published
page reads them. Runner stacks order each day's L3 groups by job count, largest
at the bottom, and keep one colour per capacity
([how the machines' work is drawn](../console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md)).

## Reader surface

These knobs decide the day's leading block, and the pipeline reads every one of
them at assemble from `config/idhazh.json` rather than a literal in a stage.
`ui.leading_stories` (5) is the most stories it may hold, `ui.leading_per_desk`
(2) the most from one desk, and `ui.leading_min` (3) the fewest worth drawing a
block for - under it nothing renders and the day goes straight to the stream.
A story's score runs from 0 to 1 as a weighted sum of five parts, weighted by
`ui.lead_reach_weight` (0.35), `ui.lead_today_weight` (0.25),
`ui.lead_freshness_weight` (0.15), `ui.lead_article_weight` (0.15) and
`ui.lead_watched_weight` (0.10); the five must add to 1.
`ui.lead_full_newsrooms` (20) is the newsroom count at which the two newsroom
parts reach 1, and `ui.lead_multi_outlet_floor` (3) how many newsrooms earn a
story the reason that says so.
`ui.lead_cluster_floor` (3) is how many distinct sources must name one registry
entity in their published titles before that watched subject counts, and
`ui.lead_max_yesterday` (1) is how many seats stories the feed dated to the
previous day may take ahead of today's; past it they only fill a seat nothing
dated today could. None of them is handed to a browser: the block is decided before
the page sees it, and the page draws what it is handed.

How the score is built, and why a shared subject is worth less than a second
carrier, is
[../../architecture/publishing/how-top-stories-are-scored.md](../../architecture/publishing/how-top-stories-are-scored.md#why-a-shared-subject-is-worth-less-than-a-second-carrier).

`digest.story_board` shapes the reading page's top-story cards, their newsroom
chart and timeline, and its Developing column. A browser reads it, so unlike the
knobs above it rides in every document; a block that names only some knobs keeps
the defaults of the rest.

| Knob | Default | Bounds | What it changes on the page |
| --- | ---: | --- | --- |
| `just_in_hours` | 3 | 1 to 24 | A top story that first led within this many hours is marked as just in |
| `unfolding_hours` | 3 | 1 to 24 | A story a newsroom joined within this many hours is marked as still unfolding |
| `growing_newsrooms` | 2 | 1 or more | How many more newsrooms than on the last earlier day it ran mark a story as growing |
| `fresh_hours` | 6 | 1 to 24 | How many hours back a newsroom's first report still counts as new |
| `fresh_newsrooms` | 3 | 1 or more | This many new newsrooms put a story in the Developing column and mark it growing |
| `developing_newsrooms` | 3 | 1 or more | The fewest newsrooms, on the current or the earlier day, that keep a story that ran before in the Developing column |
| `developing_max` | 10 | 1 or more | The most stories the Developing column lists |
| `developing_folded_shown` | 3 | 1 or more | How many Developing stories show before the reader asks for more |
| `chart_slot_hours` | 3 | 1 to 24, divides 24 | How many hours one column of a card's newsroom chart covers |
| `chart_column_max` | 8 | 2 or more | The most newsrooms one chart column stacks before it is cut short |
| `timeline_rows_first` | 3 | 1 or more | How many rows of a card's timeline show before the reader opens the rest |
| `earlier_max` | 5 | 0 or more | The most earlier top stories the page lists; 0 lists none |

`ui.items_per_topic` is retired. It was how many of a topic's stories the
all-topics page showed before linking to the rest, and the leading block
replaced that page structure on 2026-09-01. The field survives on `UiConfig` so
a config written before then still validates - an unknown key is refused - and
nothing reads it.

`ui.archive_page_size` (25) is how many stories the archive's list adds each
time a reader asks for more. The day page pages at twelve because a day is short
and the reader came to read it; the archive holds thousands and the reader came
to find one, so it opens on the same twenty-five the console's failure list
does. It hides nothing - every story is one more click away, and the order is
the published one.

`ui.archive_recent_days` is retained for configuration compatibility; the archive
no longer renders date rows or a calendar.

`ui.archive_window_days` bounds the initial recent-story list, measured from the
newest published UTC day. Existing validation against `console.window_presets`
remains compatible. Dates are now selected with native From and To inputs,
not a second window strip. `ui.archive_top_viewports` controls how far down the
archive a reader is before the back-to-top button can show, defaulting to one
viewport of scrolling. Search has its own scope;
[the archive behaviour](../../architecture/publishing/how-a-reader-finds-a-story.md#the-archive-lists-stories-and-fetches-them-a-month-at-a-time)
defines both scopes.

`ui.filter_min_chars` (2) is how many characters a reader types before an
in-place filter narrows a list. It binds both surfaces, because the day page and
the archive share one panel since 2026-09-01, and it is a knob rather than a
literal for that reason - the same rule cannot be spelled in two components
(Guardrail #6). Two rather than one because one letter narrows nothing: measured
2026-09-01 over the 12 committed days and 4,203 story titles - arithmetic over
committed text, so the spread is zero by construction - the median single letter
matches 80.2 percent of them and `e` matches 99.8 percent, against a median 0.8
percent for a two-letter pair. A first keystroke that redraws the page and
removes almost nothing is work the reader watches for no answer. The ceiling of
8 is where a field stops narrowing anything a reader would think to type.

`ui.desk_thin_max` (12) is the most stories a desk may publish and still be
called thin. A thin desk prints one sentence saying how many stories our sources
offered it and how many were too old to run; every other desk prints nothing,
because a shortfall sentence under all five is a column of absences pretending
to be information. Twelve is one page of the stream - what a reader sees before
the first `Show more` - so a desk under it is a desk they see the whole of at
once, which is where "is this broken?" starts. Measured 2026-09-02 over the 12
committed days and 56 desk-days: 7 sit at or below it, 12.5 percent, and the
record has a gap with nothing between 4 and 12, so any value from 5 to 12 selects
the same six startup desk-days and 12 adds the seventh. Arithmetic over committed
payloads, so the spread is zero by construction. It is a knob rather than a
literal because it decides whether a page speaks, which is not a number a
component may hold (Guardrail #6).

`ui.shell_seed_items` (15) is how many of a day's stories a prerendered document
carries. It is the one knob in this block a browser is never told: the root
layout inlines the rest of them into every document, and a build-only number put
there would ride to every reader on every page for ever. **It has decided what a
reading document holds since 2026-09-01**, when the topic routes and then the day
route stopped inlining their lists and began fetching the remainder: measured
2026-09-01
on the 431-story day of 2026-08-30, `gzip -9`, the first fifteen stories cost a
dated route 20,302 bytes across the two documents it emits, against 420,074 for
all 431.

**It is a floor and not the whole answer, and the home page spends the rest.**
Fifteen covers the twelve a flat list pages at and
the five the leading block draws. But a lead is chosen across the WHOLE day, so
it is not inside any prefix: measured 2026-09-01 on the 601-story day of
2026-08-31, the five sat at positions 249, 285, 337, 344 and 493. The document
carries those five as well as the seed, or their anchors land on nothing - so a
home document carries the seed plus any leads outside it. Dated day and topic
addresses use the fallback shell and fetch the served day; they emit no dated
document. `frontend/scripts/bundle-gate.mjs` enforces that document prohibition,
not the home seed's count.

`ui.payload_slow_ms` (1200) is the exact opposite knob, and the pair is worth
reading together. It is how long a reader may wait for the rest of a day before
the page says one sentence about it, and it is the one knob in this block **only
a browser reads** - the wait happens in the reader's browser, and a prerendered
document is the only channel a static site has to tell a browser anything. So
this one rides in every document on purpose, where `shell_seed_items` is kept
out of them on purpose.

What appears past it is a sentence and never a dot: no spinner, no skeleton and
no progress bar. The frame a reader already has is readable, so there is nothing
to fill, and a byte readout would be worse than nothing - a compressed response
reports its compressed length, so a bar drawn on it prints precision the number
does not carry, which
[../design-system.md](../design-system.md) already calls a bar making it up.

The bounds are 250 ms and 30 s. Under 250 the sentence fires on a fetch that was
never slow, which teaches a reader to ignore it; over 30 s they have already
decided the page is broken. Measured 2026-09-01 on a developer machine /
 / node 24.12.0, Chromium against a local preview server: a
9,731-byte served day answered in 10.2 to 22.3 ms over 12 probes, median 13 - so
the default sits about 90 times above that median and cannot fire on a healthy
fetch here. That is a server on the same machine, not a reader's connection, and
what a reader's connection costs is not something anyone here can measure. That
is exactly why the number is a knob and not a constant.

The `assist` block is on-device search. The runner embeds the day and commits
the vectors; a reader's tab embeds only the query. The first two knobs say how
much of an item the encoder is allowed to read, the last two say how much of
the archive a search reads at all, and the five `model_` knobs say where the
browser may fetch the encoder from and what it must prove about the bytes. All
of them are set from what was measured rather than from taste.

- `assist.max_tokens` (256) is how far into an item's text the encoder reads
 before it truncates. 512 is a hard ceiling because that is the encoder's
 position table, and 256 is the default because that is what the model was
 trained at. This is the one knob here that was moved out of code, and the
 move came with the measurement that says where to leave it: over the 1886
 embedded items of the six committed days, p95 is 217 tokens, p99 is 243 and
 the longest is 280, so 256 reads 99.95 percent of every token published. The
 0.58 percent of items that do run over lose a mean of 13 tokens off the end.
 Raising it would buy that 0.05 percent and re-date every committed vector, so
 it stays. What each cap drops is recorded on the
 [standing reading](../../reference/benchmarks/what-the-typescript-encoder-changes-in-the-vectors.md#what-each-cap-drops),
 and `backend/utilities/measure_encoder_parity.py --statistic p5` reproduces it.
- `assist.min_readable_letter_share` (0.5) is how much of an item's alphabet the
 encoder has to know before the item gets a vector at all. The committed
 weights carry an English uncased vocabulary. An item in another script still
 gets a vector out of that encoder - a confident, well-formed one, about which
 characters appeared rather than about the story, which no query a reader types
 will retrieve. Below this share the item gets no vector and the run logs why;
 the item still publishes and still reads normally. Half is a plain reading of
 "mostly not in our alphabet", and the corpus says the exact number does not
 matter: 3 of 1889 items score 0.0 and the next lowest scores 0.9975, so every
 threshold between 0.01 and 0.99 picks the same three items.
- `assist.search_months` (1) is how many month shards a search always reads,
 newest first. The reader waits on the download and never on the arithmetic: one
 month is a 2.53 MB vector file beside a 518 KB browse index, about 2.1 seconds
 on a 10 Mbit line at the rate the committed days ran, against 74 to 159
 milliseconds of ranking. The fetch is 9 to 30 times the ranking at every scope,
 so this knob buys download seconds and never compute seconds, and three months
 is a 14.4 second wait before the first result. One month is the only scope
 whose first search starts inside about five seconds.
- `assist.search_min_days` (7) is the fewest days of published stories a search
 tries to reach, and it is what stops a calendar shard being mistaken for a
 window. On 31 August the newest shard held 31 days; on 1 September it held one,
 so the same search reached 31 times less for a reason no reader could see, and
 finding nothing looked exactly like a story we never published. Below this
 floor a search reads one more shard, and one more only, so the cost is bounded
 at a single extra fetch. Seven days, and it is now this knob's own number
 rather than a borrowed one: it used to be justified as the week
 `ui.read_mark_days` and `console.min_window_days` also kept, and on 2026-09-06
 those moved to fourteen calendar days and to one day. The measurement is what
 still holds. The
 extra fetch fires on the first 6 days of a month, 20 percent of them, and only
 when the shard already being read is small, so the bytes a search moves are
 levelled across the month rather than doubled. Widening either knob is visible
 to a reader rather than silent: the page prints the days it searched under the
 box.

The browser keeps its own copy of the token cap in
`frontend/src/lib/assist/loader.ts`, because the config reader is server-only and
a query read further than the items it is matched against is a different
question asked silently. `frontend/tests/assist-guard.spec.ts` compares the two
and fails when they separate.

**The five `model_` knobs are the encoder's failover leg, and they are read at
build time rather than by a reader's tab.** Our own origin is primary and the
committed weights stay; these are reached only when this site has already
failed to hand a reader the encoder. `vite.config.ts` and `svelte.config.js`
read them through `frontend/asset-base.js`, so the address the browser fetches
from and the `connect-src` that permits it come from one value and cannot
disagree. None of them reaches the prerendered `/archive/` document.

- `assist.model_base_url` (`https://huggingface.co/Xenova/all-MiniLM-L6-v2`) is
 the second origin. A repository prefix rather than a bare host, so the fetch is
 built from one value; the path in it is a directory on that host and only the
 ORIGIN reaches the CSP.
- `assist.model_cdn_origins` (`https://us.aws.cdn.hf.co`) are the origins that
 base redirects a large file to. Listed because a browser checks a redirect
 target: measured 2026-09-09 from the live Pages origin, 15 reads of 15, the
 four small files answer on the base host and the 23 MB of weights answers 302
 to this CDN. Listing the base host alone would pass the small files and block
 the model, which is the worst of both - the reader waits, then gets nothing.
- `assist.model_revision` (`751bff37...`) is the upstream commit the committed
 weights are the bytes of. The contract refuses anything that is not a full
 40-hex SHA-1, because a branch hands back whatever was uploaded last and makes
 every digest below a coin flip.
- `assist.model_digests` is the SHA-256 of all five encoder files. **This is what
 makes a second origin safe at all**: the browser hashes what arrives and
 discards the WHOLE set on any miss - a non-200, a truncation, a timeout or a
 wrong digest - so provenance is never mixed across files. Without it the URL
 above would be a permission rather than a fallback. `frontend/tests/assist-guard.spec.ts`
 hashes the committed weights against this map, so a manifest that drifts fails the build
 rather than failing closed on every reader.
- `assist.model_fetch_deadline_ms` (120000) bounds the whole set rather than
 each file, because a reader is waiting on the set and a per-file deadline lets
 four slow files add up to a wait nobody bounded. Two minutes is the download it
 exists to complete: the hub serves the weights uncompressed at 22,972,370 bytes
 where our origin gzips them to 16.22 MB (measured 2026-09-08 on a laptop
 against CloudFront AMS58-P3, n=3, spread 0), about 18 seconds on a 10 Mbit line
 and about 100 on a 2 Mbit one.

## Design rationale

Console styling is a separate defaulted appearance family because the operator
needs a complete visual system without changing reader themes or the shared
viewport contract. Native validation precedes CSS production; a configuration
edit cannot become unbounded CSS. Mounted charts measure the generated type in
CSS pixels and use it for margins, gutters and tick clearance, rather than
enlarging labels over fixed geometry.

## See also

- [../config.md](../config.md) - what a knob is, and what is not one.
- [../design-system.md](../design-system.md) - design review for surfaces drawn from these knobs.
- [../console-design.md](../console-design.md) - what the operator viewport is for.
- [../search-quality.md](../search-quality.md) - what the `assist` knobs are measured against.
- [../../architecture/publishing/frontend.md](../../architecture/publishing/frontend.md) - how the published site reads them.
- [../../architecture/publishing/layout.md](../../architecture/publishing/layout.md) - the frame and the page these numbers draw.
- [../../architecture/publishing/console-charts.md](../../architecture/publishing/console-charts.md) - what `chart.*` draws.
- [../../architecture/publishing/telemetry-series.md](../../architecture/publishing/telemetry-series.md) - what `console.*` tunes.
- [retention-ages.md](retention-ages.md) - why `console.max_window_days` is a retention floor.
