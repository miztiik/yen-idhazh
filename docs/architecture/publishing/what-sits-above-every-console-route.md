# What sits above every console route

**Last Updated**: 2026-12-04

How the console keeps navigation, the selected window and dated evidence in reach
without putting a screen of repeated status ahead of the first useful reading.
[Console delivery](console.md) owns the panels and their data sources.

## One labelled navigation, not top tabs

From `frame.breakpoints_px[1]`, a persistent left rail lists every route and the
active route's named group anchors. Links pair existing glyphs with readable
route labels, not metadata prose or health colors. The selected route has an
outline and tinted surface; the same glyph appears larger beside its page
title. Descriptions remain each link's `title`. All destinations are real
anchors with their existing URLs. Recorded run failures belong to the run-health
comparison, not repeated route and global banners.

Below that breakpoint, the same links sit in a native `Console menu` disclosure.
It closes after navigation. Without JavaScript it starts open, so every route
and group remains reachable. There is one navigation tree, not duplicate hidden
menus. Group headings retain their `Top` links to a normal-flow `#console-top`
anchor before the sticky title, so a link still returns to the route's start
after the title sticks.

The shared site header uses the homepage's actual wordmark, linking to the
digest, without a second Console label. It scrolls away in normal page flow:
there is no animated shrink or compensating spacer. Reading routes keep their
existing header. No font or icon asset is added.

The theme control sits to the right of the [console's footer links](../../concepts/ui-shell.md#what-the-shell-provides-once).
It wraps to a right-aligned line when needed. The footer follows the actual
workbench content rather than overlapping it.

## Route identity and the window lead the evidence

The content column starts with the active route's visible heading and the days
control. The title, window control and one `Window: N days (UTC)` line form
one sticky band. The line names a preset, not a common data endpoint. Below
the first breakpoint, a labelled native days select replaces the radio tiles,
keeping the frozen band compact. Its measured height supplies the document's
scroll padding so anchors and focused controls are not covered. The explorer
keeps its window and Run controls in the editor. Its title and back-to-top
corner stick on narrow page-scrolling layouts; its full-height wide workbench
keeps the title in flow.

A back-to-top button appears once the brand has scrolled away. On wide screens
it floats at the foot of the navigation rail, outside chart readings, and lifts
above the measured footer when that enters view. On narrower screens it uses a
reserved corner of the sticky title band instead of covering charts. It focuses
the page heading and scrolls the document itself, with no smooth movement when
motion is disabled or reduced motion is requested.

Hardware places its recording disclosure immediately below the run count. The
closed summary flags gaps or measurement being off, names excluded runs and
states that their articles still count. Its body retains all recording dates,
missing counts, run IDs and reasons. Detailed provenance must remain reachable
without pushing the first comparison off a phone.

The layout owns the mounted window choice; each route still owns its queries,
fetch state and returned record reach. The
[window contract](which-console-surfaces-follow-the-window-and-which-say-why-not.md)
defines the mounted choice, presets and the exceptions to the shared span.

From `frame.breakpoints_px[2]`, panel groups may use the configured number of
columns without changing source order. Wide and route-verdict panels span the
group. Narrow layouts use one column. The first viewport contains the route,
selected window and a useful comparison or readout.

Each route keeps its browser title: route label, Console, then the configured
site title. Client navigation updates it just as a direct load does.

## Run completion and record reach are different dates

`Data sources` follows the content on every Console route. It groups identical
UTC spans by source and names the records behind them: packed site history,
packed archive, live snapshots, and figures included at build time. Figures
included at build time say that they update with site publication. An index or a
requested window cannot stand in for a read. Gaps stay gaps, and panels keep
local notes about missing evidence, comparisons on different windows, or the
latest run. The live snapshot's generation time appears only if it served
dates. The digest pipeline's report timestamp is not a site build time or a
measure of chart coverage; the disclosure does not present it as either.

`Refresh live telemetry` reads the live index once when live telemetry is
configured. The same index leaves the displayed readings and their files
alone. A changed index replaces the live snapshot as a whole, fetching only
the live files the open panels need. A same-named file can change without a
new timestamp; the digest already in the index makes that a different index.
The packed reader keeps its registered files. The next live read checks the
archive indexes again so a day newly packed there takes precedence.

An absent or empty live index leaves packed data visible. A refused or failed
index leaves previous readings in place with a freshness warning. If a live
file fails or does not match the index, verified files still answer and the
panel names the gap. The next live refresh can retry even if the index is
unchanged.

`Refresh all telemetry` (`Refresh telemetry` when live reads are disabled)
starts a fresh browser reader for the active chart route.
It keeps the selected preset and the existing build-time data. Both successful
and failed reads are forgotten; outstanding answers from the retired reader
cannot replace new ones. The reader releases its files when outstanding work
settles. A panel's Retry still re-asks only its unsuccessful questions.

A fresh digest pipeline report produces no standing paragraph. The browser
compares its `generated_at` in `console/band.json` against UTC days using
`console.completeness_grace_days`, rechecks at UTC midnight and on visibility,
and leaves a late or unread report warning outside the disclosure.
`covers_through` and zero compaction lag cannot establish freshness.

## Useful panels lead, not repeated summaries

The shell displays no `Latest day`, `Needs attention`, `Site size`, grouped
run-verdict band, route-worst sentence or cross-route metric carry. Navigation,
settings-change metadata and the producer's shared payload remain unchanged.
Run health keeps the actual day and run counts; Pipelines keeps its measured
per-article cost and headroom comparison.

The trade-off is no at-a-glance cross-route worst-issue ranking, coarse verdict
grouping or absolute site-size headline. Their producer records remain intact;
the route navigation and diagnostic panels provide the actionable detail.
Missing, unreachable and loading records keep their own visible states and
working retry access, never a success-shaped fallback.

## Data explorer keeps its workbench

`console.explorer_chrome` selects workbench chrome. The explorer uses the same
rail, route heading, window line, hover surface, back-to-top control and visual
tokens, but keeps its days and Run controls inside the editor. Its existing
status and result regions carry query costs, failures and chart omissions, not
the toolbar. The shared disclosure follows the workbench, outside the result's
scroll area. It has the Explorer's registry refresh, not the chart refresh or
completeness line. The wide
layout reserves the configured query room and gives remaining room to results.
Their actual minimums propagate through the frame, so a short window scrolls
the document rather than letting a result cover the shared footer.

Every console route fills the available window with configured gutters by
default. `frame.console_max_px: null` removes the centered cap; an existing
numeric value still selects a bounded frame. Drawings measure their actual
containers rather than stretching an old SVG coordinate frame. Neither path
adds a server load; direct explorer loading still uses the static fallback
document.

## Design rationale

The rail keeps labelled destinations reachable without a wide top strip.
Keeping a stable preset in the toolbar and actual source dates together after
the readings distinguishes selection, coverage and completion. Removing
repeated summaries trades immediate global alerts for space to compare the
actual readings. Letting the brand scroll away avoids a second fixed header
and layout jumps. The native phone select trades simultaneous preset visibility
for more space for the page title and reading.

Neutral surfaces separate grouping from status; typography, shared hover
tooltips and non-hover readings carry the comparison. The operator-only generated style
scope includes the outer canvas and header before paint without recoloring the
reader. [Appearance configuration](../../concepts/config/appearance.md) owns its
validated values.

## See also

- [console.md](console.md) - panels and data boundaries.
- [which-console-surfaces-follow-the-window-and-which-say-why-not.md](which-console-surfaces-follow-the-window-and-which-say-why-not.md) - shared window and dated exceptions.
- [console-site-size.md](console-site-size.md) - size and headroom.
- [console-payloads.md](console-payloads.md) - the band's producer.
- [../sources/health.md](../sources/health.md) - source retry behavior.
- [../../concepts/console-design.md](../../concepts/console-design.md) - wording and chart meaning.
