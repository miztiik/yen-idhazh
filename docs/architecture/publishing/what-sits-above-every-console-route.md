# What sits above every console route

**Last Updated**: 2027-01-01

How the console keeps navigation, the selected window, theme control, and dated
evidence in reach without putting a screen of repeated status ahead of the first
useful reading. [Console delivery](console.md) owns the panels and their data
sources.

## Unified opaque sticky top bar

Every operator route renders one compact, 100% opaque single-row sticky top bar
(`header_min_height_rem`, default `3.25rem` / `52px` on desktop and tablet;
`3rem` / `48px` on phones `<640px`, `background: var(--color-bg)`,
`border-bottom: 1px solid var(--color-rule)`).
Its menu, name and left edge are the same on every page of the site
([one top bar](../../concepts/ui-shell.md#what-the-shell-provides-once)). A subtle drop shadow appears once
the page scrolls (`data-scrolled="true"`) so content never bleeds behind the
bar, and a `2px` bottom-edge **`HorizonBeam`** (`HorizonBeam.svelte`,
`placement="bottom"`) sweeps whenever `windowSource.busy` is active so mid-scroll
window changes give immediate `0px`-height feedback. Like the reading header,
the bar steps away while the reader scrolls down and returns on the way up; the
Data explorer's stays put.

- **Desktop (`>=1024px`):** Leading identity shows the shared menu button, the
  `--font-wordmark` (`Yen Idhazh`, linking to `/`), a hairline,
  `<h1 id="console-route-title">` (text-only, no icon), and optional
  `/ <Tab label>` on tabbed routes. Trailing controls hold `N days (UTC)`, the
  inline neutral `StoneGroove` `WindowControl` (`SlidingGroove.svelte`, omitted
  on Data explorer), and a chat link when the chat page is offered. The
  theme switch is a row in the menu.
- **Tablet (`640px` to `1023px`):** Replaces the inline heading with the
  `[<Route> v]` pill trigger (`32px` visual height, `44px` hit area) opening
  the Route + `On this page` bottom sheet, while keeping the inline neutral
  `StoneGroove` `WindowControl` on one row.
- **Phone (`<640px`, Option A1 compact chrome):** Single `48px` sticky row only
  with zero second row and zero horizontal overflow down to `360px`: menu
  button, the site's name and the
  `[<Route> v]` pill on the left; `[<N>D v]` pill (when not on Data explorer,
  tabular numerals) on the right. The console footer keeps only
  `Back to digest` and `Source code`.

The sticky bar's measured height sets `--console-toolbar-height`, which drops to
zero while the bar is away so the rail takes its place, and
`--console-bar-height`, which always supplies the document's
`scroll-padding-block-start` and anchor scroll margin, so in-page `#group-id`
jumps and Back-to-Top never tuck the first heading beneath the bar.

## Collapsible desktop rail, scroll-spy, mobile bottom sheet, and window popover

From `frame.breakpoints_px[1]` (`1024px`), a sticky left rail lists every
Console destination plus the active route's named `panel_groups` anchors. It
runs from the top bar to the bottom of the window against the left edge, with a
rule on its right side only. Its height does not depend on the page, so it
keeps one size while panels load. The footer sits in the same grid, under the
content column only, so the rail stays in place to the end of the page,
including on the Data explorer when its workbench is taller than the window.
`content_gap_rem` (default `1rem`) sets the space between the rail and the first
panel. Links pair existing `16px` glyphs with readable route labels, not
metadata prose or health colors, and the current destination is a filled row
with an accent glyph. All destinations are real anchors with their existing
URLs.

- **Bottom-Ghost collapse toggle (desktop only):** A borderless toggle sits at
  the foot of the rail beneath a `1px` top rule, using `panel-left-close` /
  `panel-left-open` and a `"Collapse"` label. There is no keyboard shortcut for
  toggling the rail. Expanded, its icon aligns on the exact vertical axis of
  the route icons above (`rail_width_rem`, default `13.25rem`); collapsed
  (`rail_collapsed_width_rem`, default `3.35rem`), icons center symmetrically
  and labels and group anchors hide. The collapsed state persists in
  `localStorage` with a storage-refusal guard. Chart containers coalesce resize
  updates per animation frame through `observeWidth` so rail transitions reflow
  smoothly.
- **Deterministic scroll-spy (`computeActiveSection`):** Active route group
  links in `ConsoleNav.svelte` track scroll position via
  `frontend/src/lib/console/track-active-section.ts`, highlighting the active
  section with a subtle neutral/accent wash and a `2px` left accent bar. Clicking
  a group link locks the highlight during smooth scroll (released early on
  `wheel` or `touchmove`), and short-page bottom checks prevent a middle section
  from jumping to the last section prematurely.
- **Thumb-zone Route + `On this page` Bottom Sheet (`<1024px`, `ConsoleRouteSheet.svelte`):**
  JS-enabled mobile and tablet viewports remove the standalone in-flow menu
  card, reclaiming ~70px above the first panel. Tapping `[<Route> v]` opens an
  accessible bottom sheet (`role="dialog"`, `aria-modal="true"`,
  `max-block-size: 72dvh`, rounded `1rem 1rem 0 0` top corners, grab handle,
  backdrop scrim) containing all 7 Console routes and the active route's
  `On this page` section anchors. It closes on link click, `Done`, `Escape`, or
  backdrop tap, restoring focus to the trigger. A `<noscript>` rule reveals the
  native `<details>` menu when JavaScript is disabled.
- **Floating Window Popover (`<640px`, `ConsoleWindowPopover.svelte`):**
  Tapping `[<N>D v]` opens a compact floating dialog immediately beneath the
  `48px` sticky bar showing `Time window`, `N days (UTC)`, and the full-width
  5-preset neutral `StoneGroove` (`1D / 7D / 14D / 30D / 90D`). Selecting a
  preset updates the window and closes cleanly after the thumb glide (`0ms`
  under reduced motion); `Escape` or outside tap dismisses immediately and
  restores focus to the trigger.

Every page, console or not, has one `32px` floating Back-to-Top button at the
lower right (`BackToTop.svelte`), and no page or section adds its own. Once the
top marker has left the window (the console's scroll sentinel, or the reading
header's), it shows only while the reader scrolls back up, so it does
not sit over what they are reading; Tab reaches it at any time. It focuses the
page heading and scrolls to `y = 0`, without smooth motion when motion is
disabled or reduced motion is requested.

## Shared route frame, horizontal tabs, and unified panel elevation

Console routes compose their shared `WindowControlSource`, optional horizontal
tabs, and `RouteStatus` through `ConsoleRouteFrame.svelte`.

- **Horizontal underline tabs (`RouteTabs.svelte`):** Heavy multi-workflow
  routes such as Operations divide sibling views into an accessible
  `role="tablist"` horizontal underline strip of full-path links with `14px`
  icons (`/console/operations/<tab>/`, backed by static client-entry
  HTML files on GitHub Pages so direct navigation and reloads return HTTP `200`,
  with a graceful redirect for legacy `?tab=<id>` bookmarks). Voices uses the
  same strip for its three prerendered pages, `/console/voices/`,
  `/console/voices/classification/` and `/console/voices/ranking/`. Only the active
  tab's panel(s) mount and query. Below `640px`, a 4- or 5-tab bar of short
  labels switches to a zero-clip fit grid (`12.5px` labels, `40px` tap height),
  so every Operations tab stays visible inside `390px` phones without sideways
  scrolling or clipping. A bar with long labels, such as the story-group views,
  sets three tabs to a row and wraps each label onto two lines instead.
- **Flush top alignment:** Empty `RouteStatus` paragraphs collapse (`0px`
  height and margin) and `.panel-group:first-of-type` removes its top margin at
  all viewport widths, keeping chrome above Panel 1 at ~56px on Pipelines mobile
  and ~105px on Operations mobile. Where a panel's toggle, query and refresh
  buttons sit is in [console design](../../concepts/console-design.md).
- **Unified `Panel.svelte` and `HorizonBeam`:** One state-aware `Panel.svelte`
  owns ready, loading, quiet, missing, unreachable, and refused states,
  reserved dimensions, retry controls, coverage notes, metadata attributes, and
  a built-in `loading` prop rendering a flush `3px` top-edge **`HorizonBeam`**
  (clipped by `--console-panel-radius`, `0px` layout shift, suppressing inner
  `Reserved.svelte` beams via context so panels never draw double beams). The
  former `VoicesPanel.svelte`, `voices/RecordFrame.svelte`, and
  `machine/RecordFrame.svelte` wrappers are retired.
- **Light and Dark panel elevation:** Both themes establish clear figure-ground
  separation from `config/appearance.json` (`console_style.colors` and
  `console_style.elevation`): dark mode pairs `#151513` canvas and `#21211e`
  surfaces with a crisp border, subtle top specular hairline
  (`inset 0 1px 0 rgba(255, 255, 255, 0.06)`), and ambient drop shadow; light
  mode pairs warm `#eceae4` canvas and `#fffefa` surfaces with a hairline border
  and soft layered shadow. Setting `theme.elevation_enabled: false` removes all
  shadows cleanly.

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
Returning to a visible tab on the same UTC day checks freshness without
restarting panel reads. A new UTC day moves the query window.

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

Consolidating the menu, wordmark, route title and window selector into one
opaque single-row sticky top bar eliminates two-row header clutter and keeps
the window control reachable without scrolling to the footer. On phones
(`<640px`), moving the 5-preset window selector into a floating popover behind
`[<N>D v]` and moving `<1024px` route navigation into a thumb-zone bottom sheet
behind `[<Route> v]` (with a `<noscript>` native `<details>` fallback) reclaims
~130-145px above Panel 1 while keeping every touch target at `44px`. Making the
desktop rail collapsible to an icon-only strip reclaims chart width on dense
multi-panel views without hiding destinations. Click-locked scroll-spy keeps
on-page section tracking truthful on short viewports. Full-path horizontal tab
views split independent workflows like Operations into focused workspaces with
clean URLs so unselected panels never mount or fetch, and fit all four tabs on
a `390px` phone without clipping. Unifying `Panel.svelte` (with built-in
`HorizonBeam`) and `ConsoleRouteFrame.svelte` removes parallel wrapper frames
while giving both light and dark themes clear surface elevation.

Group headings carry no return arrow of their own. The first heading sits at
the top of the page, so its arrow did nothing, and further down an arrow landed
on top of the floating button.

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
