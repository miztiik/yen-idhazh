# How a day page is arranged

**Last Updated**: 2026-12-28

A day page from top to bottom: the header that names the day, the topic row, the
leading block, the story stream and the footer that is its links and nothing
else. Home, dated and topic URLs use the same full-width shell, with the leading
block above the stream. Every rule here is about the page rather than the story
on it - what one item shows is
[what-a-story-shows-and-where-each-fact-sits.md](what-a-story-shows-and-where-each-fact-sits.md).

## The all-topics page leads with the day's chosen stories, and nothing is dropped to do it

A day of 586 items rendered as one queue had no usable first screen. Items are
appended in plan order, which is per-vertical, so the payload reads
`[run 1: ai..., business..., energy...][run 2: ai...]` and the first twelve on
the page were the top twelve of whichever vertical id sorted first. That is an
accident, not an edit.

**From 2026-09-01 the page opens on `DigestDay.leads`** - at most
`ui.leading_stories` stories, chosen across the whole day by the pipeline, each
carrying why it leads. Below `ui.leading_min` the block does not render and the
day goes straight to the stream. What the block shows a reader is
[../../concepts/digest.md](../../concepts/digest.md#the-days-leading-stories);
how a lead is chosen is
[../sources/discovery.md](../sources/discovery.md#a-second-order-over-the-same-day-the-leading-stories).
Its cards, their newsroom squares and the panel that opens under a row are
`frontend/src/lib/components/stories/`, tuned by `digest.story_board`. A card's
reports come from the day file itself; only opening a story that ran before reads
that earlier day's file. Beside the block, the
[Developing column](../../concepts/digest.md#developing-stories) is chosen in the
browser over every story of the day, so it needs no field the day does not carry.
The home page's prerendered document carries what each top and developing story
needs, because its seed holds those stories but not every report of them.

Three rules make this hierarchy rather than truncation:

- **No item is removed, hidden or editorially re-ranked.** A lead names a story the stream
 already holds, and the block draws what the
 payload hands it rather than re-ranking anything in the browser.
- **Every lead's story is rendered, so every anchor resolves.** The stream draws
 the head of the reading order plus every lead, never twice. Subsequent batches
 append below those already-visible stories rather than moving the leads.
 That is not a nicety: measured 2026-09-01 on the 601-story day of
 2026-08-31, the five leads sat at positions 249, 285, 337, 344 and 493, so a
 page holding only the head is a block whose links land on nothing - and
 SvelteKit's own `handleMissingId` check fails the build rather than shipping
 it.
- **A topic route and an active filter draw no block.** Both already have a
 subject, and a lead outside what the page is showing is a link that scrolls
 to nothing.

**What this replaced, and what it cost.** Until 2026-09-01 the view rendered one
section per vertical showing each topic's first `ui.items_per_topic` stories and
a link into the topic route. It was hierarchy bought by hiding: on the
431-story day of 2026-08-30 it drew 15 stories and put 416 behind five links.
The pill row is the way to a desk now, where every topic is already its own
prerendered route, and the flat stream below the block carries the whole day.
`ui.items_per_topic` is retired and read by nothing.

The arithmetic lives in
[frontend/src/lib/day-shape.ts](../../../frontend/src/lib/day-shape.ts), the way
the run strip's axis does, so the rules can be tested without a browser.

## Every digest address uses one reading shell

Home, dated, topic and story-fragment addresses use the full window width with configured gutters. Their
leading stories sit above the stream and story prose fills each card's content
width. The item footer stays beneath the prose. A topic pill changes the story
selection, a date link changes the edition and a fragment focuses its story;
none changes the frame, prose width or number of columns.

The controls precede the leads in `digest.sections`. The topic pills are one row
with a glyph per desk, scrolling sideways on a narrow screen, and the row stays
under the header while the list scrolls past. The search field opens from a
button beside the row and closes again only by taking its query with it.
Filtering can hide the leading block without moving the field above it. Section
ownership follows the configured order even when no leads are visible: controls
never transfer between render loops, so the input keeps its DOM identity, focus
and caret. An absent leading block creates no reserved blank space.

### Continuation and reading controls

The initial stream contains the head of the reading order and every visible
lead. "Show more stories" appends the next portion of that order beneath
the cards already drawn, without replacing their mounted elements or inserting
labels between articles. The button, a bar showing the share of the list drawn
and the displayed-versus-reachable story count are centered. Activation focuses
and scrolls to the first appended article, and the pager's polite status also
announces how many were added.

While the day's payload is pending, the pager says "Loading more..."
and cannot accept duplicate requests. A failed payload leaves the current
stories readable and uses the route's existing explanation and retry action.
Already-loaded stories appear immediately, without an artificial wait.

Below continuation, "Unread only" and "Clear read marks" sit together without a
visible heading or read count. They remain reachable when all stories are
hidden. Clearing marks affects this edition on this device, acknowledges
completion and retains the control's focus.

The homepage footer links the previous published edition as "Day before", with
its date in the link's name, when one exists. "Archive" (named "Archive &
search" on the home page) is the single entry for finding any other day. Console
and source code follow. Each link carries its glyph: equal columns on a phone,
one centred line on wider screens.

A floating circular up-caret appears after the top of the page leaves view. It
returns to the edition heading, moves keyboard focus there and respects reduced
motion and the configured motion switch. Its position clears the site footer
and device safe area; it does not add another row inside the story stream.

### The zones are config, and they scale with the root font size

`frame.zone_mark_rem`, `frame.zone_rail_rem` and `frame.zone_aside_rem` are read
by [scripts/build-frame-css.mjs](../../../frontend/scripts/build-frame-css.mjs)
and written into `--zone-mark`, `--zone-rail` and `--zone-aside`, the same way
the frame width and the measure already are - a column width has to be right on
the first painted frame, so it cannot be injected from a layout.

They are `rem` because a reader who set their browser text larger needs the
furniture beside the text to grow with it. That is the one property of this
layout no screenshot can check: `14rem` and `224px` are the same number at the
default font size. Each zone's used width must scale by 22/16 when the root
font size changes from 16px to 22px.

## The header states each publication fact once

The header names the day on screen and, under it, when it was last updated.
`DayNotice` keeps the same facts for a screen reader and the page outline,
with the published count supplied by the caller; it never counts the seed or
the currently visible items. An empty day says `No stories today`, and a single
story uses the singular. The count a sighted reader needs is on the All pill.

The update time comes from `generated_at`, not a run-history entry or the site's
deployment clock. A missing stamp omits the time.

### Design rationale

The header identifies the edition rather than reporting pipeline progress.
Failure counts, run numbers and additions since first publication remain in
recorded payloads but do not render above the stories. The wordmark has no
tagline; `digest.tagline` remains compatible configuration for the homepage's
description metadata, not visible header copy.

`introduced_by_run` is on every item and is drawn nowhere. It briefly was: from
2026-08-31 a flat list carried one hairline divider - `Added later today` -
before the first item a later run added. **The divider was deleted on
2026-09-01.** It named a run boundary, and a run is our schedule rather than the
reader's - somebody reading past it does not know what run 3 is and cannot do
anything differently for knowing. The fact a reader wanted from it is when the
story happened, and plan 25 row #5 puts that beside every story's own heading,
in digits they already read. Authority: Editor, plan row #16.

**The field stays on the served-day projection even though nothing renders it.**
Taking it off is a change to `DigestView` - a contract, its schema, its version
stamp and the read side of any shell already in a browser - and that is a bigger
decision than deleting a divider. It costs 1.16 gzipped bytes an item. The
comment in `frontend/src/lib/payload/project.ts` says the same thing, so the
next person to read that allow-list does not have to trace a renderer that is
not there.

## No summary of the summaries

Asked for, and Reader ruled **no**, decisively:

> Every other piece of text on that page has a link under it, so when a sentence smells wrong I can go check. A paragraph at the top summarising the day would be the only text on the page with nowhere to click.

It would also be three removes from the source - a summary of summaries of articles - and every layer of compression is a layer of invention. The compact edition header instead identifies the date, published count and recorded update time.

## The footer is its links, and nothing else

```
Day before  Archive  Console  Source code
```

Links only, because they are the only thing in a footer anyone came to use.

**It printed six blocks until 2026-08-31 and three until 2026-09-09.** Two of the
six stated today's run - which run produced the day and at what time, and how
many stories did not finish. The footer is on every page that has one, so both
were printed under `/archive/` and `/console/`, which render no day at
all, and printed a second time under `/`, where
[the day notice](#the-header-states-each-publication-fact-once)
was already saying them. The current header keeps only the edition facts
described above; pipeline failure counts no longer appear there.

**Three more went on 2026-09-09, and those did not move anywhere.** They are the
build line - the commit and the deploy date - and the promise about what is
deleted. Every one is a fact a later build or a later day can change, and the
footer is on every page, so each rewrote the bytes of every document on the site
whenever anything published. **That is the finding, and only a hash could catch
it**: measured 2026-09-09 over the 19 committed days, publishing one more day
left the 21 August document at 32,014 raw bytes exactly and changed its SHA-256,
so the page said the same thing and arrived as different bytes. No size gate
could ever have seen it. The row also takes 521 raw and 187 gzipped bytes off
every page that has a footer, but that is the small half of it: the point is that
a page for 21 August now depends on 21 August and on nothing else.

**It is `frontend/src/routes/+layout.ts` rather than `+layout.server.ts`, since
2026-09-09.** A server load is not only a read - it is a promise that a file
called `<route>/__data.json` exists, and SvelteKit's client asks a static host
for one whenever any node in the branch has a server load. Only a prerendered
route has such a file. The root layout is above every route on the site, so
keeping its `load` on the server decided that for all of them, and a route that
ever stopped being prerendered would meet the framework's error screen instead of
its own page. The knobs travel as `__UI_CONFIG__` instead, which
`vite.config.ts` resolves once per build out of the same `uiConfig` the server
reader owns - a knob a surface needs is imported into the bundle at build time
and never fetched
([../../concepts/config.md](../../concepts/config.md#build-time-config-versus-shipped-config)). Page options went with the
file, so `/` and `/archive/` each declare `prerender = true`
themselves. It takes about 230 gzipped bytes off every prerendered document,
because the config no longer rides in each one as a server-load payload.

What the reader loses is written down rather than implied, under "Design
rationale" in
[../../concepts/design-system.md](../../concepts/design-system.md).
The short version: the commit was the site's own provenance and there is now no
way to tell which build a page came from, the verification sentence was the only
place that told a stranger why an item is allowed to say it is unsure, and the
retention promise is stated on `/archive/` alone. The quiet-day panel keeps its
two ways on and loses the one that named a date: "Latest day - 8 September 2026"
is now "Today's digest", the same destination under an address no later run can
change, and
[frontend/tests/day-states.spec.ts](../../../frontend/tests/day-states.spec.ts)
is what forced a second link rather than one - a screen with nothing to do on it
reads as a dead site. **No replacement surface was built.** A manifest a page
fetches to print a commit was considered and refused - the commit is not worth a
file, a schema, a request and a cleanup story.

**`/404` never carried any of this, and that is worth writing down because the
plan that made the first change assumed it did.** The document is the adapter's
fallback shell: no footer, no layout payload, no rendered day, 4,351 raw bytes on
both sides of the change. The one gzipped byte it moved is in the content hashes
in its `modulepreload` list, which are the same length and different characters
once any component changes.

## Design rationale

Grouping the all-topics page by topic is hierarchy, not truncation, and the distinction is the whole argument. [layout.md](layout.md) forbids removing or demoting a published item, and [../../concepts/digest.md](../../concepts/digest.md) says a reader's time is protected by ordering and hierarchy - so the fix for a 586-item day had to come from typography rather than from a cap. Every item stays published, in its published order, one prerendered click away. The rejected alternative, truncating the day, would have made the page look like a digest by making it stop being one. Authority: Jony, with Reader as the check.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| A summary of the day's summaries | The only text on the page with nowhere to click, and three removes from the source. | Reader |
| A cross-topic "top stories" strip on the day page | The payload carries no cross-vertical rank, so the page would have to invent one at read time. The page renders; it does not think. | Jony |
| Truncating a long day to protect the reader's time | Ordering and hierarchy protect it. Dropping items a run published is not a typography fix. | Jony |
| Grouping a day that ran to a single topic | One heading over the whole page states what the page already says, and it puts items behind a link that leads back to the same list. | Jony |
| One paragraph per later run in the day notice | Three runs printed three near-identical sentences saying one fact. One total says it once. | Jony |
| A divider naming the run that added an item | A run is our schedule rather than the reader's, and nobody reading past it can do anything differently for knowing. | Editor |
| Computing "today" in the browser or at build time | The browser would vary by reader timezone, and the build clock would let a stale deploy claim a date the payload does not carry. | - |
| A manifest a page fetches so the footer can print the commit | The commit is not worth a file, a schema, a request and a cleanup story. | - |

## See also

- [frontend.md](frontend.md) - what a build writes and what a browser fetches, and where the rest of the reader's surface is written up.
- [what-a-story-shows-and-where-each-fact-sits.md](what-a-story-shows-and-where-each-fact-sits.md) - the item this page lays out.
- [how-a-reader-finds-a-story.md](how-a-reader-finds-a-story.md) - the filter panel that spans both columns.
- [layout.md](layout.md) - the frame, the routes and the rule against re-ordering a published day.
- [../../concepts/digest.md](../../concepts/digest.md) - what the leading block is for a reader.
- [../sources/discovery.md](../sources/discovery.md#a-second-order-over-the-same-day-the-leading-stories) - how a lead is chosen.
- [../../concepts/config/appearance.md](../../concepts/config/appearance.md) - the `ui.*` and `frame.*` knobs this page reads.
