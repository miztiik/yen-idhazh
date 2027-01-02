# UI Shell

**Last Updated**: 2027-01-02

**Known noncompliance:** Existing prerendering does not meet [Telemetry Intent](telemetry-intent.md) and will be removed as existing pages migrate. All new designs, charts and visuals must render in the browser; none may be prerendered.

What the shared page frame provides, what each surface owns, and how it handles
loading and failure. Visual styling belongs to [design-system.md](design-system.md);
story content belongs to [digest.md](digest.md). This page states the intended
design, not a claim that the existing implementation already meets it.

## Rendering policy

Static hosting does not require prerendered content. Publish code, assets and data
files; the browser fetches what the current view needs and draws it there.

- Do not add prerendered pages, charts or visuals, or bake their data into HTML.
- Move existing prerendered surfaces to browser rendering. Their current behavior is a migration task, not a pattern for new work.
- Use shared browser data readers for loading, validation and queries. Presentation components receive validated data rather than each inventing a fetch path.
- Browser filtering, sorting and chart queries are allowed. Do not recompute editorial scores or silently change the pipeline's publication decisions.

The console's data and chart rules are owned by
[Telemetry Intent](telemetry-intent.md) and
[how a console chart gets its data](console-design/how-a-console-chart-gets-its-data.md).
The current console still prerenders its route shells. Published-ledger panels
fetch and draw native answers in the browser; private build-time inputs
remain on Pipelines, Summaries, Voices and Judgement. Hardware carries only
configuration and words before its native reads. Operations has a static entry
shell without evidence, and Data explorer uses the fallback document.
[The console boundary](../architecture/publishing/console.md#rendering-direction)
names those exceptions. Retiring a chart engine does not change that architecture
or publish private inputs.
Current implementation details belong to the
[frontend architecture](../architecture/publishing/frontend.md).

## The surfaces

| Surface | Owns | Reads |
| --- | --- | --- |
| **Digest** | Published stories and notices about a partial run. | The digest payload. |
| **Archive** | Finding and opening a previous day. | The published-day index. |
| **Dashboard** | Evaluation trends without recomputing scores. | The evaluation records. |
| **Console** | Pipeline operation, model results and source health. | The telemetry ledgers, queried for the current view. |

Keep operator health off the main reading path. A new surface needs a named user
need. All surfaces owe readable figures, tables that fit the screen, and plain
labels. Technical content does not excuse technical shorthand. Use noun phrases
for panel titles and "the visual planner" for that actor.

## What the shell provides, once

- **Page frame:** shared header, navigation, footer and spacing. Every page's
  header is one bar, styled once in
  [site-bar.css](../../frontend/src/styles/site-bar.css) and loaded by the app,
  the docs and the lab reports, so it has the same height and the same menu and
  name at the same spot on every page; a page adds only its own label and
  actions. It holds a menu button at the left (the chat, Console, Docs, Labs,
  Thinkle once readers see it, and the light or dark switch, each a row with its
  glyph), the wordmark, and then what the reader is on: the day and when it was
  last updated, or the page's name. The menu is one list,
  [list-menu-entries.ts](../../frontend/src/lib/menu/list-menu-entries.ts); the
  app draws it, and the site build draws it into the docs and the lab reports,
  so no page can offer different links. Reading pages also offer the chat at the
  right. The header steps away while the reader scrolls down and returns when
  they scroll up or tab into it; the Data explorer's stays put, and the Lab
  report, whose one script only switches the theme, lets its header scroll away.
  The footer links the previous published
  edition as Day before (home page only), the archive, the Console and the
  source code, each with its glyph: equal columns on a phone, one centred line
  elsewhere. The console footer offers Back to digest and Source code, not
  reader search, a link to itself, or a duplicate theme switch. The archive
  omits the footer so its single search surface ends with its stories. Every
  page shares one small floating Back to top button at the lower right. Once
  the top of the page has left the window it shows only while the reader
  scrolls back up, and no page or section adds its own. The chat page is a
  full-screen app: the same header carries the page's own actions, and the
  question box stays at the bottom. It has no footer and no Back to top button.
- **Story continuation:** Show more stories, the share of the list shown and
  the displayed count belong to the list before the footer. Only a fully shown,
  unfiltered edition gets an end marker; narrowed views name their own endpoint
  and unfinished loads keep their wait or retry. Unread only and this edition's
  read-mark reset sit under Reading options at the end of the list.
- **Data loading:** validate fetched and cached payloads at the same boundary. A malformed payload must not leave a blank page. Publication checks still run before publishing; a successful static build is not proof that every day is valid.
- **Page states:** shared loading, empty, missing and degraded behavior. Console routes compose their window slot, optional horizontal full-path tabs (`RouteTabs.svelte`), and route status through `ConsoleRouteFrame.svelte`, and render ready and degraded panel states through one unified `Panel.svelte`.
- **Local logging:** the browser console records which payload failed and why. No remote log collector or reader tracking.
- **Reader preferences:** read marks, theme choice, and the desktop console navigation rail's collapsed state use `localStorage`, never cookies. Bound reading history and tolerate unavailable or full storage.

The operator layout keeps the window choice in memory across console routes.
A new mount opens on the configured default. The
[console shell](../architecture/publishing/what-sits-above-every-console-route.md)
owns its unified opaque single-row sticky top bar (the shared menu button,
homepage wordmark, text-only route title on desktop or `[<Route> v]`
bottom-sheet trigger below `1024px`, desktop tab breadcrumb (omitted when the
tab has the route's own name), `StoneGroove` inline window selector on
desktop/tablet or `[<N>D v]` popover trigger below `640px`, a chat link
on desktop, and bottom-edge `HorizonBeam`; the theme switch is in the menu),
collapsible desktop glyph rail with click-safe scroll-spy, `<noscript>` mobile
`<details>` fallback, and neutral circular back-to-top behavior.

A storage permission or quota refusal must not stop page hydration, the theme
control, or the desktop rail toggle. Keep the current choice usable for this
page, and report the unsaved preference in the local browser console. Other
unexpected errors are not storage refusals and must remain visible.

Browser chrome follows the resolved page background after client navigation as
well as a theme change. The console palette must not remain on a reading route.

## Every page handles five states

Loaded content is the normal case. Design these five additional states:

1. **Empty:** the payload exists but has no items. Say so.
2. **Missing:** the host returns 404 or 410 for the requested day. Offer the archive.
3. **Waiting:** the request is pending. A reading page names the wait after `ui.payload_slow_ms`, without a spinner, skeleton or progress bar. Console panels reserve their dimensions immediately with responsive CSS ghost silhouettes and sweep the GPU-composited top-edge `HorizonBeam` (`HorizonBeam.svelte`) after a `120ms` debounce (settling to a calm static full-width bar under reduced motion), with a `2px` hairline on the sticky top bar during window refreshes.
4. **Unreachable:** another fetch failure occurred. Keep existing content, name the failed request, offer retry and list days available offline.
5. **Degraded:** keep truncated or missing-visual items readable inline. Reader
   pages show no summary-quality warning or quality glyph; quality evaluation
   remains in the backend and operator console.

Never report a failed connection as an unpublished day. Never clear usable content
or leave a blank page because another request failed.

## The day runs newest first, and every story carries its own time

The stream runs newest first without dropping published stories or changing the
editorial leading block ([placement.md](placement.md)). Put each story's own
absolute UTC timestamp beside its heading, not on a shared rail or behind hover.

Use `HH:mm UTC` only when both the viewed edition and the story's publication
day are actual UTC today. Otherwise print `DD MMM YYYY HH:mm UTC`, for example
`15 Nov 2026 23:30 UTC`, including a two-digit day and the year. Every dated
article on an archived edition gets its full publication date, even when it
matches that edition. A previous-day article in today's edition also gets its
full date. Never substitute the edition date for the story's own date.

Resolve today from the mounted reader's UTC clock, not the build time or payload
generation time. Refresh at UTC midnight and when the page becomes visible,
regains focus or returns from the browser's page cache. Before the browser clock
is available, including without JavaScript, keep the full date rather than
guessing that the edition is today.

Print first-sighting timestamps as plain UTC text with no inline warning icon; `time_source` remains recorded in the payload and DOM attribute. If `time_source` is unknown, show no time. If an older record has no attribution, do not invent one. A relative time may supplement, never replace, the absolute one.

Use the same type and wrapping as the other item metadata and label each clock
`UTC`. The semantic time element retains the original timestamp in `datetime`;
only its visible label changes. On a dated page the stamp replaces the day link;
search results keep the day link instead. These rules apply to browser-rendered
content too.

## What the shell must never do

- Depend on a runtime backend, send reader behavior elsewhere, or load tracking code. A third-party static asset is judged on bytes, licence and privacy, not hostname.
- Interrupt reading with signup, cookie banners, rating requests or notifications.
- Hide a low-confidence item or truncate the day to make the page look better.
- Use `Notification`, `PushManager` or background sync. Installation does not grant permission to schedule work or contact the reader.

## Installable, and readable with no network

The manifest and service worker support rereading days already opened. They do not
create an account, report reader activity or prefetch the archive.

- Keep a retirement mechanism. `ui.offline_version` and `ui.offline_retired_through` control it. Both the worker and the page check retirement; a retired worker deletes its own caches and unregisters, and the page must not register it again. Failure to fetch the retirement declaration is not an instruction to retire.
- Precache basic shell assets, not all application JavaScript or unopened days. Cache requested code as needed. Keep day data separate from the build's shell cache so a new deployment does not discard offline reading.
- Bound saved days by both `ui.offline_days_kept` and `ui.offline_bytes_kept`. Measure cached body bytes, not compressed transfer headers. Retain at least one day even when it exceeds the byte limit. Do not put the search model, runtime or retirement declaration in that day cache.
- Fetch the shell and day payloads from the network first. Revalidate day payloads against the host; use the saved day only when the network request fails. An HTTP error still reaches the page's missing or unreachable state rather than being hidden by an old copy.
- Validate cached data as fetched data. Missing optional visuals may degrade the page, but must not prevent the saved text from being read.
- Restrict the shell cache to its declared assets and opened routes. It must not collect every same-origin request or duplicate telemetry and search caches.
- Isolate pages. A page may use more than one processor core only when it arrives with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, which GitHub Pages cannot send, so the worker adds them to what it answers, cached copies included, and to the runtime's thread script. A first visit is isolated from its next full load; nothing reloads it. `ui.offline_isolate_pages` turns this off and keeps offline reading.

## Base-path discipline

Resolve internal links, assets, payloads and manifest paths under the GitHub Pages
project prefix, including on deep routes. Keep manifest paths relative to its URL.
See [deployment](../how-to/ship-to-github-pages.md).

## Design rationale

- Browser rendering follows the no-prerender direction and [Telemetry Intent](telemetry-intent.md). A shipped implementation cannot override it.
- Shared loading and validation keep error handling consistent across surfaces.
- The list ends with reading actions, the footer with destinations. Native
  links work even if the digest fails to arrive or JavaScript is unavailable.
  Keep the shared footer independent of the current day's data and build
  identity so unrelated pages do not change with every edition.
- Readability is a requirement for operator pages too, not decoration.
- A spinner reports neither progress nor failure. A named wait and stable panel dimensions communicate what is missing without moving content.
- Cookies transmit reader state with requests. Local preferences need not leave the device. Offline caches retain requested content without fetching the archive.
- A service worker can outlive a broken page, so retirement must work from both the worker and the page before registration.
- The offline worker sends the isolation headers because on a static host a worker is the only place they can be added. `coi-serviceworker` does the same job but brings a second worker and reloads the page on a first visit. The policy is `require-corp` rather than `credentialless`, which Safari does not support. Under it a file from another host must arrive with CORS, which every download here already does; the content policy already refuses other sites' images.
- Background cache refresh does not update a day already rendered. Network-first day reads prevent an older offline copy from replacing newly published content; a failed cache write must not discard a successful network response.
- A floating corner button always sits on something: page content runs closer to the window edge than the button is wide. So Back to top shows only when the reader turns back up the page, never while they read down it, and stays in the tab order for keyboard readers.

## See also

- [telemetry-intent.md](telemetry-intent.md) - browser-owned data loading and the no-prerender goal.
- [digest.md](digest.md) - the item this shell frames.
- [design-system.md](design-system.md) - the tokens and states the chrome uses.
- [telemetry.md](telemetry.md) - the browser-console logging rule.
- [evaluation.md](evaluation.md) - what the dashboard renders.
- [../architecture/publishing/frontend.md](../architecture/publishing/frontend.md) - the shape of each surface, the read mark, and the console.
- [../architecture/publishing/layout.md](../architecture/publishing/layout.md) - the routes these surfaces sit on.
- [../how-to/ship-to-github-pages.md](../how-to/ship-to-github-pages.md) - the deployment runbook and base-path handling.
- [../../CLAUDE.md](../../CLAUDE.md) - section 11, the published-site verification gate.
