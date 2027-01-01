# Design System

**Last Updated**: 2027-01-01

Shared rules for typography, layout, colour, motion and controls. [Console design](console-design.md) owns panel-specific presentation; [appearance configuration](config/appearance.md) owns tunable values.

New designs, charts and visuals render in the browser. Do not add prerendered data surfaces. The console uses d3, with no ECharts engine or server-side chart renderer. Its remaining private build-time inputs are not precedents for new panels; [console delivery](../architecture/publishing/console.md#rendering-direction) names that boundary.

## Typography is the interface

- Home, dated, topic and archive pages share one full-window reading shell with configured gutters. Story prose fills the card's content width, including search results and fragment-linked stories.
- The console alone releases the outer reading-frame gutters so its desktop rail meets the viewport edge. The sticky bar and chart content retain their configured gutters. A configured numeric console maximum still caps the rail-and-content grid; collapsing the rail returns its space to the plots, which redraw at their measured widths.
- The site footer's top rule reaches both viewport edges and its one line of links is centred. The console footer keeps a filled band aligned to its frame.
- Keep an item's hierarchy to title, summary and provenance. Use the configured display face for titles and the reading face for prose; data uses tabular numerals.
- Keep article type readable on phones. Reduce columns before reducing prose size. Pair each size token with its leading token.
- Edition headers and topic controls are unboxed. Story cards, the top stories' included, keep their surfaces and edges.
- Every page's top bar is styled in [site-bar.css](../../frontend/src/styles/site-bar.css): the menu, the name, a divider as tall as the name's capitals, then the page's label. The label is sized from the name (`--bar-label-size`, `--bar-label-weight`), so the two stay in proportion; a page never sets its own.
- Use the configured display-face toggle and type scale. The top stories block reads in the story face (`--font-story`), chosen for headlines read side by side, which the display-face toggle turns off with the others. Do not add a font for a single decorative treatment.

## The state-driven styling pattern

Reflect state through classes and `data-` attributes; let CSS render it. Loading, empty, degraded and truncated states must be explicit. Summary-confidence diagnostics belong to the operator console, not reader-facing warnings or coloured glyphs. Use payload metadata rather than a bespoke layout for each item.

Inline styles are for genuinely dynamic values such as coordinates or computed widths. Fixed appearance belongs in tokens and classes.

## Design tokens

[tokens.css](../../frontend/src/styles/tokens.css) and `config/appearance.json` own colours, type, leading, spacing, radius, elevation, frame widths and motion. Name tokens by purpose. Keep non-colour scales outside theme blocks; tune both themes explicitly.

The console's `console_style` family is generated over the entire operator page,
including its canvas and header, before paint. It supplies neutral light/dark
surfaces, actions, paired type roles, compact controls and panel spacing.
These overrides are Console-only. The site wordmark reads a dedicated
`--font-wordmark` token declared on `:root` (`InterVariable`) and the shared
`--wordmark-weight` token (`300`), so
Console heading settings never alter the brand face. Console headings use
self-hosted `InterVariable` at weight `400` in a strict monotonic scale with no
Georgia serif fallback: `page_title` H1 (`1.75rem` / `2.15rem`), `group_title`
H2 (`1.25rem` / `1.6rem`), `panel_title` and `chart_title` H3 (`1.0625rem` /
`1.4rem`), and `subpanel_title` H4 (`0.9375rem` / `1.3rem`). The one return control,
`BackToTop`, is a neutral monochrome circular `go-top` chevron rather than
accent green, and the theme switch swaps
between `theme-light` (sun) in dark mode and `theme-dark` (moon) in light mode
to name the destination theme. Ordinary single-measure charts use clear blue
for their marks and readings, not the first category colour. Named quantities
keep their colour when the plot palette changes. Fetch is cyan, Extract is
navy or muted periwinkle, Summarize is berry, Analyze is charcoal or silver,
and Checking is navy or periwinkle. The failure-stage stack and its picker
use their own Fetch and Extract fills. Cache and visual planning keep their
plum. Positional categories, such as Explorer's chosen columns, take flat
fills from the selected palette. Hardware uses configured fills for known
exact L3 capacities and the selected palette for the rest. Use labels beside the fills,
surface-coloured separators at stack joins and focus outlines against the
surface rather than the fill. The axis paint is not a category fill. Absence
keeps its reserved neutral. Status green,
amber and red belong to verdicts, not ordinary measured lengths or counts.
The sea green `--chart-published` role marks what reached the edition in the
Chart drawing flow and daily chart-type fills, not whether a run succeeded.
[Run health](../architecture/publishing/what-the-pipelines-route-draws.md#run-health-is-one-panel-the-days-articles-and-every-run-under-them)
and the At a glance cards share a clear blue publication role, distinct from
both run verdicts and Chart drawing. Chart-type Proposed outlines have their
own blue rather than using the ordinary measurement role.
The [Hardware RAM chart](console-design/how-the-machines-work-is-drawn-and-what-may-not-be-pooled.md#resource-use-separates-time-cores-and-memory)
draws RAM left in measurement blue, shaded from the tightest shard to the
roomiest. The
[largest-call bar](../architecture/publishing/console-machine.md#model-performance)
uses a configured blue-to-red gradient for its measured share, not a verdict.
Parked wait uses copper in both timing
panels, not the ordinary measurement role. Confidence and movement
retain their own roles.

| Token family | Meaning |
| --- | --- |
| `--band-*` | Confidence expressed as readable text |
| `--fill-*` | The same status meanings expressed as filled marks |
| `--chart-measure` | Ordinary measured marks, regardless of subject |
| `--chart-published` | Published counts, not a success verdict |
| `--chart-run-published` | Run health and At a glance publication bars |
| `--chart-1` to `--chart-7` | Positional categories, not good/bad verdicts |
| Named chart and judge roles | The same reading keeps its colour across presets |
| `--chart-8` | Neutral absence, not failure |
| `--movement-*` | Whether a change improved or worsened a measure |
| `--source-swatch-*` | Source identity fill and paired ink (`-text`), plus the unread/read ring |
| `--glyph-tone-*` | Chrome and topic glyph colours, slotted by desk order; never a verdict |
| `--newsroom-lightness`, `--newsroom-chroma` | How strongly a newsroom's mark takes its publication swatch's hue |
| `--story-*` | How fast a story is moving (hot, warm, cool, ice), always beside its word |
| `--label-tone-*` | Perceptual OKLCH soft fills and paired inks for desks and lenses |
| `--pill-sentiment-*` | Outcome polarity fills, inks, and borders (`positive`, `negative`, `neutral`) |
| `--pill-stance-*` | Contrasting opposing-pole fills, inks, and borders for live stance axes |
| `--pill-hot-*` | The home page's [hot-topic pill](#the-hot-topic-pill): a solid fill and its ink |
| `--tint-*` | Restrained surface treatments |
| `--type-*` | The family of a column's data type, as readable text |

Do not substitute one family for another. A categorical series colour must not imply confidence. A source tint must not become an unreadable chart stroke.

### The reading item is a surface, and it does not float

Use the item surface, configured corner radius and a hairline. There is no shadow at rest. Hover and keyboard focus may add the configured shadow and accent edge, but the card does not rise: its title is not itself a link. Preserve a visible edge in both themes.

### A fill is not a text colour

Use status fill tokens for solid marks and band tokens for text. The fill's contrast against its surface is at least 3:1, below 4.5:1 in light and below 9:1 in dark. Existing surface tests check these bounds; do not replace the text ramp to adjust a fill.

### Movement colour reads the measure, not the sign

Declare polarity with the measure: lower-is-better, higher-is-better or no-agreed-direction. Zero and directionless changes are neutral. Print the sign and explain a neutral direction where needed. Movement colours are distinct from confidence colours: slower does not mean invalid.

Headline directions live in each route's `config/console/<route>.json` under `polarity`, keyed by panel or measure, so changing which way is green needs no source edit. A route that asks for a direction it does not name stops the build; a headline that asks for none stays neutral.

`HeadlineMetric` percentage delta pills use dedicated high-legibility operator tokens (`console_style.colors.{light,dark}.headline_delta_good` and `headline_delta_bad`, emitting `--headline-delta-good*` and `--headline-delta-bad*`) so small day-over-day pills read clearly on both themes while preserving `lower-is-better` polarity (fewer failures down-arrow is green). These tokens are scoped strictly to `HeadlineMetric` delta pills and the deviation marks beside them, and never repaint chart bars, series lines, or ordinary movement text.

**Deviation marks** flag a reading far from its earlier readings: a triangle up for above, down for below. One module, `frontend/src/lib/charts/flag-deviations/`, computes the baseline and draws the chart mark, legend, hover line and headline chip. A caller picks the colour code by passing the measure's direction: the good side takes the pill's green and the bad side its red. A caller that passes none keeps the attention amber and blue, for a warning that is not a verdict.

### The source swatch is a fill, and its floor is 1.5:1

Filled means unread; hollow means read. Keep every source swatch visible against the item surface at 1.5:1 or above. The source is also named in words, so hue alone carries no identity requirement.

### A value the scale cannot hold does not go on the reading surface

Do not use arbitrary bracketed utility values or authored pixel sizes on reading routes. Use tokens, relative units, fractions and measured dynamic values. A one-pixel hairline and media-query breakpoints checked against configuration are the defined exceptions. Shared components follow the reading rules when a reading route uses them.

## Colour is one signal, never the only one

Pair semantic colour with words, shape or position. Keep labelled controls, semantic landmarks, visible focus and keyboard access. Follow `CLAUDE.md` section 0a for audit-tool scope.

Decoration may use colour without encoding a fact. A decorative wordmark still has to be readable: every gradient stop clears 4.5:1 against the page background in both themes. The wordmark holds still on reading pages; in the chat's bar its gradient drifts slowly, and stops under reduced motion.

### A label's shape says whether it can be tapped

Hollow outlined labels (`FilterBar`) are navigation links or filter buttons. On
a story eyebrow, non-interactive taxonomy tags are borderless tinted fills
(tighter soft-rect `--radius-sm` for desks, rounded `--radius-full` for lenses)
drawn from config-generated OKLCH label tones (`reader_palette.label_ramp`),
while inspectable classification pills (`sentiment` and live `stances`) pair a
tinted fill with a matching `1px` border to signal their hover/focus/tap
taxonomy tooltip. All reader pill, label, and source-mark colors come from
`config/appearance.json` (`reader_palette`), pair color with words and shape,
and never borrow pipeline confidence hues (`--band-*`).

### The hot-topic pill

The home page marks a story in a hot topic or event with a solid "Hot topic" pill
and a flame glyph wherever it draws the story as a card, at most one a card. On
a list or related-search card it comes first in the trailing pill group and
wraps with it on a phone; on a top or developing story card it sits above the
headline. Pressing it shows its tooltip and never opens or closes the card. It
is filled where sentiment and stance pills are tinted, because it reports what
is busy today rather than classifying the story. `--pill-hot-bg` and
`--pill-hot-text` in tokens.css give it one flame orange a theme, off the
confidence hues. Its tooltip states the rule's inputs: the topic's name or the
event's headline, the reports and outlets in the window against the window
before, and the counting time in UTC.
[Hot topics](../architecture/track-topics.md#hot-topics) says when it shows.

Primary controls use tap-height targets. Secondary publisher links in a compact item footer currently use the footer's line height; this is a smaller phone target, not the standard for a new control bar.

### Content on demand is a `<details>`, not a button

Use native disclosure for content already present but hidden. Use a button when an action extends an existing list. Preserve keyboard operation and expose state without relying on a second handwritten control protocol.

### No reader-facing surface scrolls sideways

Wrap variable-width labels and use a configured disclosure count for overflow. Do not hide a horizontal scrollbar and leave the hidden contents behind it. Grids must allow their minimum track width to fit the available container. The one exception is the topic row: wrapped, its pills took three lines of a phone before the first story, so it is one row that scrolls, fades at the edge it runs past and keeps every pill reachable by keyboard.

### A control only sticks where it is one band

The reading header and the topic row each take one band and stick. The header
steps away while the reader scrolls down and returns on the way up, and the topic
row takes its place; the search field is a second band only while the reader asks
for it. Other sticky controls occupy one band at the width where they stick. The
listening player is one floating card at the foot of the page, three rows deep on
a phone (the sentence's sound wave, what is being read, the controls), shown only
while a story is read, and the page keeps that much room below its last line. Console
navigation uses a persistent collapsible left rail on desktop (`>=1024px`),
and a thumb-zone route bottom sheet (`<1024px`, with a `<noscript>` native
`<details>` fallback) opened from the sticky bar. Its menu button, wordmark,
route identity or pill trigger and `StoneGroove` window control (inline
`>=640px`, or `[<N>D v]` pill opening a floating popover below `640px`) share one
measured single-row sticky bar (`52px` desktop, `48px` mobile) with zero second
sticky row and zero horizontal overflow. This does not permit sideways
scrolling on reading pages.

### `StoneGroove`, `HorizonBeam`, and `SteadySlot`

Shared console radio selectors (`WindowControl` and Corpus's `By run / By day`
grain toggle) reuse **`SlidingGroove.svelte`** (`StoneGroove`): a calm warm
neutral recessed capsule groove (`border-radius: var(--radius-full)`, zero blue
chroma) paired with one GPU-composited sliding thumb
(`transform: translate3d(calc(var(--active-idx) * 100%), 0, 0)`,
`220ms cubic-bezier(0.22, 1, 0.36, 1)`, disabled under reduced motion):

- **Light theme:** warm stone track (`#e2dfd6`, border `#d0cabe`, ink `#434038`)
  with a crisp matte white thumb (`linear-gradient(180deg, #ffffff 0%, #f9f7f2 100%)`,
  ink `#1c1c17`).
- **Dark theme:** recessed obsidian track (`#11110f`, border `#2c2c27`, ink `#a8a296`)
  with a matte graphite thumb (`linear-gradient(180deg, #32322d 0%, #282824 100%)`,
  top specular hairline, ink `#f5f2ea`).

`CorpusThermalMeter` keeps its own crisp light-stone circular knob over the
six-stop `THERMAL_STRIP` so it remains high-contrast over colored thermal fills
in both themes. Dismissible selection chips (`PinChip`, marked `data-pin-chip`)
keep full pillbox ends (`--radius-full`) and a 45-degree pushpin
with an outlined handle and a solid pointed needle.
On a phone, a panel grain selector starts a left-aligned control row under its
title. Panel query and refresh actions stay on the right, and each selector
option uses the configured minimum control height.

Loading and partial-read progress reuse **`HorizonBeam.svelte`**: a
GPU-composited `@keyframes horizon-sweep` (`translate3d(-100%, 0, 0)` ->
`translate3d(395%, 0, 0)`, `1.35s cubic-bezier(0.4, 0, 0.2, 1)`) feathered
`var(--gradient-wordmark)` beam mounted flush on `Panel.svelte` (`3px` top
edge), standalone `Reserved.svelte` frames (`3px` top edge when no parent panel
beam is active), and the sticky Console topbar (`2px` bottom edge during window
changes). It debounces appearance by `120ms`, fades out over `180ms` on settle,
causes `0px` layout shift, and renders a calm static full-width bar under
`prefers-reduced-motion: reduce` (`0.65` panel opacity, `0.55` topbar opacity).

To eliminate vertical jump when hovering, stepping, pinning, or clearing a
partial-load counter, console panels use the **`SteadySlot`** pattern: a
dedicated fixed-height row (`.steady-slot` / `data-steady-slot`, `1.5rem`
reserved whether empty or populated) paired with `lockReadoutHeight` on the
readout strip beneath it so container-width-locked high-water height prevents
subsequent bands from shifting.

Console selects follow the active site theme, not the operating system theme.
Where the browser supports a styled native picker, the selected and hovered
options keep readable text on the Console selection tint.

### The reading page spends its width in four named zones

Use the source mark, prose and item footer. Zone widths are configured relative units, not pixel substitutes. The source mark sits inline at the leading edge of the card eyebrow so the monogram, headline, summary prose and item footer share one left edge across the full card width. Every digest route places leading stories above the stream. All reading routes, including archive results, place the item footer beneath the prose, leaving the full card width for stories.

### Story prose uses the available width

Titles and summaries share the full content width on digest and archive routes.
Archive browse links and unavailable-summary fallbacks also use the available
width rather than a separate prose cap. Verify zone widths also scale when the
root font size changes.

### A chart's column is set by what the chart was drawn at

Console histogram bins (continuous intervals) and compact single-series count
bars keep square corners, flat tops and straight baselines. Stacked daily
columns (`DateSeries` with `roundStackTops = true` by default and
`CorpusBarPlot`) clip the stack to one rounded upper outline. The total height
determines the radius, so a thin top segment does not square the whole stack.
The helper clamps the default `6px` radius to half the column width and the
column height, with no rounding below a `4px` width or `2px` height.
Baselines stay square and joins stay straight inside the outline. Zero parts
stay in the readout; they never cap a positive stack. A named
baseline-zero mark is opt-in and appears only once on a wholly zero stack.
Legends sit strictly below their chart and are never duplicated above a
readout strip. A compact key centres its swatches, labels and values on one
row when there is room.

The filled date chip and plot pin use the same pin paint. The chart fits the
pointed glyph inside the pin circle and keeps the circle above the plot's top
rule. When a key owns the reading, the selected date and its clear action sit
in that key, not on a separate line.

Horizontal comparison bars keep pill ends using the configured `--radius-full`.
Shared `chart-bar` and `chart-bar-stack` styles round each complete filled
outline; additive joins stay flush, including when an end segment is narrower
than the radius. Rounding never changes measured lengths, scales, markers or
overflow. Range bands, background regions and icons are not comparison bars.

Draw against the actual content width in CSS pixels. Do not shrink a wide drawing until its labels are unreadable. Reserve the figure's dimensions to avoid layout shifts; choose a simpler layout when the available width cannot hold its labels.
The [chart contract](../architecture/publishing/where-a-drawing-becomes-pixels.md#design-rationale)
defines how the producer shortens long source labels without changing their source wording,
and omits a chart if two different labels would become the same.

Size a story figure to what it shows, not to the window or the length of the
summary. Size the plot from its marks and label clearance at the card's actual
width; let titles, readings and keys wrap in the normal page flow. Move crowded
slope readings below the marks. Thin optional axis guides before adding space.
A change in viewport height alone must not stretch or shrink the same figure.
If a readable figure extends past the screen, scroll the page. Never shrink
text, clip facts, add an inner scroll area or remove a supported family to fit it.
The [chart rationale](../architecture/publishing/how-a-story-chart-is-drawn-and-what-refuses-one.md#design-rationale)
owns the sizing rules for each family.

Every SVG text string on a reader chart must resolve to at least `--text-xs`,
with one drawn unit equal to one CSS pixel. The reader browser gate checks
this on the canary day at 390 CSS pixels, including the figure's content width,
mark readings and stable geometry after navigation and reload. That viewport is
a browser test case, not a minimum chart width; narrow and wide geometry checks
stay in the logic tier. This text floor does not govern console charts or repeat
the visual validator's mark-count limits.

### Every fact a drawing shows is reachable without a pointer

The accessible description and visible marks come from the same drawing data. An item chart is one tab stop whose name includes every displayed reading and its unit. Do not require a keyboard user to tab through every mark in a long story stream. Compare the complete pointer-visible and keyboard-accessible fact sets in tests.

Every measured console chart adds the same visible hover tooltip, sourced from
its typed column, record or printed-track readings. Keep the standing strip or
printed facts, exact keyboard/touch inspection and honest missing states.
`chart.hover_readout` controls only this additive pointer surface; it never
disables non-hover access. The
[shared console chart rules](console-design/the-rules-every-console-chart-obeys.md)
own selection, placement and the bounded renderer inventory. Reader-chart
interaction is unchanged.

A chart shows its title above the marks and its optional caption below them.
Both are untrusted text, never markup. Missing framing takes no reserved space.
Bars and dots draw in columns when each category or series label and its exact
reading fit side by side beneath the mark. Otherwise they use horizontal rows,
keeping the label and reading with their mark and wrapping text when needed.
The same fit rule applies at every width. A comparison uses one measure fill
unless it distinguishes named groups or uses a zero baseline to show both
positive and negative bars in the same recorded unit. Named groups take
precedence over sign and keep their own labels; do not add a legend that
repeats those labels. Green and red on eligible bars mean above and below zero,
not improvement or decline in quality. Zero is neutral; keep the zero line and
exact readings so colour is never the only cue. Other families retain their
own emphasis and series cues.
Bars rank by numeric value, largest first, with original order for equal values.
The full row and accessible reading order move together, including source values.
Other chart families keep their own semantic order. The accessible name
includes the framing and original source figures for converted values.
Pies show the article's stated total and every named share in a visible list
beside the circle where room allows, and below it when it does not. The circle
never carries the only copy of a value or a category name.
Histograms show every recorded range from low to high, with a count bar and its
number at the bar's end. The heading says "Number of values", and the accessible
name repeats all ranges and counts; no bin or count is carried by colour alone.
The [chart contract](../architecture/publishing/where-a-drawing-becomes-pixels.md#design-rationale)
explains why old or ambiguous charts are refused and what that costs.

### A control that needs a script is not left on the page without one

Hide or disable script-dependent controls until they can act. Provide a truthful no-script state, and retain working navigation and native disclosure where available. Do not promise that fetched charts exist without JavaScript or leave an input that accepts typing but does nothing.

### A diagram a narrow column cannot hold becomes a list, never a smaller diagram

Derive the wide diagram and narrow list from one dataset. Show only one representation at a time, preserve every count, and test their equivalence. Do not trade legibility for smaller type or a scrollbar that hides the comparison.

## Sufficiency is a gate, not a taste

Design review asks whether the changed surface communicates its purpose,
shows a clear first point of attention, and remains usable. Judge the surface
in a representative view with realistic content. Include one narrow view only
when the change can affect its layout. Review another theme or data state only
when the change affects it. This review does not create a test case per page,
panel, width, theme, chart or state.

Keep the meaning and readings of a drawing consistent with its data. Make the
readout usable with keyboard and touch, and make unavailable evidence clear
without treating it as zero. The owning design or data contract defines any
specific behavior that matters. Do not turn these principles into a fixed
matrix of selectors, wording, boxes or per-panel gate drivers.

The browser suite checks one representative shared layout and interaction.
Lower-tier tests cover deterministic readers, column contracts and query
bounds. Visual review is for the changed design; it is not a recurring
inventory of every panel.

Judge useful first-screen content and access to facts, not total page height. A reduction must state what the reader loses.

## Motion vocabulary

Use `fadeIn` for arriving content, Horizon Beam (`shimmer` driving a shared
GPU `transform: translateX(...)` on a `2.5px` top-edge wordmark-gradient beam
inside `Reserved.svelte`) for the console's reserved loading box, the `220ms`
GPU thumb slide for capsule radio grooves, and `toastIn` for a notice. Animate
transform, opacity or paint-only properties, not layout.

Reader chart shells stay static. The browser test inventories running animations on
the shared reader page, before and after loading its item stream and after navigation;
it also repeats the check with reduced motion. It must not gain one animation per
reader visual or chart type.

Reduced motion removes movement, thumb slide transitions, and animated sweeps;
`Reserved.svelte` settles to a calm static full-width wordmark-gradient bar and
responsive CSS ghost bar silhouettes with zero active animations. Setting a
duration to zero is insufficient if it leaves an interaction transform or a
frozen mid-sweep band. Do not remove transforms that position an element rather
than animate it.

Do not use spinners. Keep existing reading content available while more arrives; show a slow or failed fetch as a concise state with retry. Console panels reserve their own room with responsive CSS axes and ghost silhouettes rather than stretched fixed-width placeholder SVGs. Show progress numbers only when a real measurement supplies them.

## A machine's state is a sentence, never a dot

State cost before a download, progress while it is measurable, readiness when complete, and a useful failure with retry. Every cancellable wait offers a stop without disabling unrelated content. Use the configured download size rather than a copied number. Do not imply that initialization progress is measured when the runtime reports none.

The one exception to this rule, and to "Do not use spinners", is the chat: while an answer has no words yet, eight dots in the wordmark's gradient may grow in and fade beside its sentence, as decoration only, never in place of the sentence, still under reduced motion, and on no other surface.

## Icons

Use the existing icon system by id. Most glyphs are Lucide strokes; the topic pills, site menu and footer use Phosphor duotone fills. Every glyph is one `currentColor` and takes a `--glyph-tone-*` token where colour helps find it, always beside its word; do not add a handwritten inline path or a second theme-specific artwork set. [Icon provenance](../../frontend/src/lib/icons/PROVENANCE.md) owns source and update details.

The Voices glyph uses paired speech bubbles to represent multiple publication
sources, not a radio signal or a network connection.

Icons belong in controls, chrome and declared classifications. Do not invent a story type with a decorative headline icon. The archive link and empty-day panel use the calendar-check glyph (`archive`) to match the Archive page's date control; story timestamps print plain UTC text without an inline warning glyph. Console destinations in the left navigation rail select generated `IconId` values (`workflow` for Pipelines, `activity` for Operations, `console` for Hardware, `summaries` for Summaries, `judgement` for Judgement, `voices` for Voices, `ledgers` for Data explorer), while Operations and Runners sub-tabs pair labels with `14px` icons (`zap`, `layers`, `council`, `gardener-compact`; `runners`, `resource-use`, `model-performance`). `icons.spec.ts` checks that each destination and tab glyph renders SVG geometry. `icons.stroke_px` sets the line width in screen pixels (`1.5 px`), and `Icon.svelte` converts it to Lucide's 24-unit grid for each icon size (`14 px` for inline info, compact controls, panel header buttons and route tabs, `16 px` for rail and standard buttons). The `pin` glyph uses a filled needle to keep its point legible inside the circle. Pass the target `size` prop to `Icon` instead of CSS-stretching a `16 px` SVG so stroke thickness stays constant across all sizes. Inline help triggers (`ChartMethod`) use `<Icon id="info" size={14} />` inside an `inline-flex` button so the mark sits vertically centered beside panel titles. At density 3, a 1.5 px icon line is 1.50 px beside a weight-600 label stroke of 1.68 px, so the icon does not outweigh its label.

## Charts render in the browser

Use d3 for chart arithmetic and browser rendering. Theme values come from shared tokens. The browser measures the occupied width; floor fractional pixel widths when needed to prevent a resize loop. Reserve stable height where the chart's row count allows it.

Do not introduce an engine that prerenders charts or requires a runtime server. Removing a chart engine does not remove route-shell prerendering or authorize publishing private inputs. Data preparation may happen in the producer; native console drawing and interaction happen on the reader's device.

## A figure on a chart is the article's or it is ours, and it never has to be guessed

- Preserve source spans for stated values and a traceable derivation for computed values.
- Draw a converted quantity once, in its converted unit. Include the source's original text in the accessible description when it differs.
- Label computed shares, counts and aggregates as computations, not quotations from the article.
- Do not draw an unsupported value. Publish the item without a picture when no valid drawing remains.
- Shortening a number's notation does not permit smaller or illegible type.

## Design rationale

One token system and payload-driven states keep meaning consistent across pages and themes. The home page uses the available story width; other reading routes retain a measured prose block. Browser-drawn charts adapt to the actual device. Shared drawing data keeps marks, descriptions and narrow layouts consistent.

The Console keeps its custom category order as the default. Presets restyle
positional groups without changing what a familiar stage, status or control
means. Clear blue makes ordinary measurements easy to pick out without
borrowing the colours used to identify a stage or a verdict. Hardware's job
counts and capacities are already expressed by the marks and labels. Shading
each segment again does not add a reading.

The digest drawing and console share the locale, SI prefix threshold and
significant digits declared in `visuals.number_format` in `config/idhazh.json`.
Bar and dot comparisons use [one shared scale for ticks and exact readings beside the names](../architecture/publishing/how-a-story-chart-is-drawn-and-what-refuses-one.md#design-rationale).
Each reading carries its own recorded unit, if present. Console notation is unchanged.
Where formatting differs from the article's text, the accessible description
keeps the original characters.

Measured values, axes and dated readouts share the configured precision and SI prefixes. Exact event counts retain every digit with the same locale's grouping. Standalone component tests provide the real page's number settings through the shared server-render helper or browser component mount; a missing page context still fails rather than choosing another locale.

Operator and reading surfaces have different visual jobs. A console-only scope
allows a full replacement of navigation, controls and evidence hierarchy
without recoloring published stories. Console chart geometry consumes the
computed label size, leading, tracking and measured text width; changing type
must change the space reserved for it.

Histogram bars, range labels and the accessible name all use the same recorded
bin edges and counts, so a reader sees one distribution rather than two
independently calculated versions. Range labels keep the configured precision
unless distinct recorded edges would otherwise display as the same value.

The [shared footer](ui-shell.md#what-the-shell-provides-once) is its links under
a thin gradient rule, equal columns of glyph over word on a phone and one
centred line elsewhere; only the console footer keeps a filled band. Keep
secondary links quieter than the action that continues the current task.

The chat page reads as a conversation: the question in a tinted bubble on the
right, the answer straight on the page at the reading measure, one reading font,
and no source numbers inside the words, so the words come first. Above an answer,
its steps are one quiet column that can be opened: what was understood, searched,
sent and thought. Below it, each checked sentence carries its verdict in words
with a `--band-*` icon, and the colour only repeats the words. Sources fold behind
a pill of three rings; opened, each row carries one tinted, numbered seal that
runs through the colour range, red for the first and ice blue for the last
(`--thermal-hot` to `--thermal-cold`), and the same way-out arrow as
`Read the original`. A foldaway part shows its outline only while open. A count
leads with its number.
The wordmark gradient marks the chat itself - its spark, the send button, the
waiting dots, the download bar and the question box's outline while the reader
is in it, turning very slowly and still under reduced motion - and never
anything on a story, so decoration stays apart from anything a reader judges.
Icon buttons under an answer are bare marks, with no ring.

## See also

- [console-design.md](console-design.md) - operator presentation rules.
- [ui-shell.md](ui-shell.md) - shared page chrome.
- [digest.md](digest.md) - reading-item structure.
- [config/appearance.md](config/appearance.md) - appearance controls.
- [telemetry-intent.md](telemetry-intent.md) - browser rendering and data requirements.
- [../how-to/run-the-gates.md](../how-to/run-the-gates.md) - visual verification.
