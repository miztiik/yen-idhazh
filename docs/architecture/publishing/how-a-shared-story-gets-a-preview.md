# How a shared story gets a preview

**Last Updated**: 2026-12-28

What does a chat app show for a shared story link, which stories have a page of
their own, and what happens to a link the build wrote no page for?

A dated page is drawn in the browser from the fallback document, which answers
with status 404 and names no story, so a chat app has nothing to preview. A share
link therefore points at a small static page written by the build, which carries
the preview tags and sends a person on to `/<date>/#<item_id>`.

## The share page

`s/<date>/<item_id>/` under the site's base path, where `<date>` is the UTC day
and `<item_id>` the published story id.

- **Tags.** `og:type` `article`, `og:site_name` (the configured site title), `og:title`,
  `og:description` (the summary cut at a word to `description_max_chars`),
  `og:url` and the canonical link (both the share page itself), `og:image` with its
  type, size and alt, and `twitter:card` `summary_large_image`.
- **A person** is moved on by `s/go-to-story.js`, which replaces the address with
  the story's, and the page also shows a visible link for a browser with script
  off. It is a script rather than a `meta` refresh because a chat app follows a
  refresh away from the tags it came to read.
- **Its own content security policy.** `default-src 'none'`, with same-origin
  script and images and inline style only.
- **Fetched text stays text** (Guardrail #11). Every value is HTML-escaped, and a
  story id must match the published id contract before it names a directory.

## Which stories get one

The newest `window_days` days in the publication inventory, read as named day
files, and on each of them:

- every story in the day's `leads`, and in `earlier_leads` where a day has it;
- every story group's head (`same_story_as` empty) whose group reached
  `min_newsrooms` distinct newsrooms.

A newsroom is the source's `publisher_id` in `config/sources.json`, or the source
id where the catalog names none. A folded group member has no page of its own.

## The card

A 1200x630 PNG beside the page (`card.png`), painted with the dark theme's colours
from the site's stylesheets:

- the site's name in the wordmark gradient, and the UTC date;
- the headline, at most `headline_max_lines` lines;
- "N newsrooms", counted as the reading page's cards count them (the day with
  the last earlier day the story ran, then the day's share), and the reading
  page's newsroom chart drawn large with its
  hours: one square per newsroom, its first report, stacked in columns.

The layout and colours are the page's own: the columns come from
`digest.story_board` (`chart_slot_hours`, `chart_column_max`), and a square
takes its newsroom's colour. A report with no recorded time is counted but not
drawn.
The fonts are committed static Inter instances, listed in
[`PROVENANCE.md`](../../../frontend/scripts/share-pages/fonts/PROVENANCE.md).

## A link to a story with no page

A story outside the window, below the threshold or folded into a group still has
a share address. The host answers it with `404.html`, and the client route
`s/[date]/[item_id]` sends the reader to the story. It has no preview. The route
redirects only when both segments are shaped like a date and a story id, so an
address cannot be turned into a redirect off the site.

## The share button

`ShareStory.svelte` takes `date`, `itemId` and `title`. It opens the device's
share sheet with the absolute share page address, or copies the address and says
"Link copied". An opened top or developing story carries it beside "Read the full
story".

## Where it is built

`frontend/scripts/build-share-pages.ts` runs in `npm run build` after staging and
before `vite build`. It writes `frontend/static/s/`, which is git-ignored and
replaced whole each build, so a story leaving the window leaves no page behind.
The service worker precaches neither the pages nor the cards.

The absolute address comes from `SITE_ORIGIN`, which the Pages workflow reads
from its configure step, plus `BASE_PATH`. A build without it, such as a local or
CI build, addresses the `vite preview` default.

A day adds its own pages and the oldest day drops out, so the weight stays with
the window: 110 pages over three days came to about 5 MB and about 40 s of build
time on a developer machine when measured on 2026-12-28.

## Configuration

`config/share-previews.json`, held by the config check:

| Knob | Default | Meaning |
| --- | --- | --- |
| `window_days` | 3 | Newest published days that get pages; 0 writes none |
| `min_newsrooms` | 3 | Distinct newsrooms a non-lead story needs |
| `description_max_chars` | 200 | Longest preview description |
| `headline_max_lines` | 3 | Headline lines on the card, at most 3 |

## Design rationale

The page is a generated file rather than a prerendered route. It needs none of
the app: a route would ship the site's header, styles and client bundle to a
page whose one job is to leave, and its data would have to be fetched again in
the fallback for stories the build did not write. Escaping is left to
`escape-html`, and the card to `satori` and `@resvg/resvg-js`, which draw it at
build time without a browser or a server. The price is those three build
dependencies, about 38 MB installed, the committed fonts, about 150 KB, and the
build time above.

## See also

- [frontend.md](frontend.md) - the documents a build emits and the fallback that answers dated addresses.
- [what-the-site-weighs-and-when-it-stops-fitting.md](what-the-site-weighs-and-when-it-stops-fitting.md) - the 1 GB cap these files count against.
- [../../concepts/design-system.md](../../concepts/design-system.md) - the colours and type the card borrows.
- [../../reference/repository-layout.md](../../reference/repository-layout.md) - which directories are generated.
