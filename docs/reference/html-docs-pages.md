# The HTML docs pages

**Last Updated**: 2027-01-02

Which files make up the interactive HTML docs, what does a page need to join
them, and how does the site serve them? The site serves them under `/docs/`,
linked from its menu and footer. From a checkout, open
[docs/index.html](../index.html) in a browser; there is no build and no server.

## Files

| File | What it answers |
| --- | --- |
| [index.html](../index.html) | The docs home. |
| [assets/list-docs-pages.js](../assets/list-docs-pages.js) | Which pages there are, in which section and order. |
| [assets/draw-docs-frame.js](../assets/draw-docs-frame.js) | Theme, header, contents bar, breadcrumbs, previous and next, footer. |
| [assets/draw-docs-rail.js](../assets/draw-docs-rail.js) | The left rail: every page, and the headings of the page on screen. |
| [assets/docs-frame.css](../assets/docs-frame.css) | Layout, type and shared parts, on the site's tokens. |
| [stage-docs-pages.ts](../../frontend/scripts/stage-docs-pages.ts) | Which of these files the site build copies into its `docs/`. |
| [publish-docs-file.ts](../../frontend/scripts/publish-docs-file.ts) | What changes in each copy, so it works on the site. |

Charts load d3 from cdn.jsdelivr.net from a checkout. Without it, the pages'
numbers still work.

## What the site build changes

The build copies only the pages `list-docs-pages.js` names and the files they
load, and changes the copies:

- Links to Markdown and code open the file in the repository. A link to a file
  that does not exist fails the build.
- d3 is served by the site. A page loading any other third-party script fails
  the build.
- Each page gets a content policy that runs only the site's files and the page's
  own inline scripts.
- The frame gets the site's own menu, the one every page has, with the theme
  switch in it. From a checkout there is no menu, so the header keeps a theme
  button.
- The frame links back to the digest and to the repository.

A change to a page, style or script here runs the site build in CI.

## Where a page goes

The home page follows one story through the app, from a newsroom's feed to an
answer about it, and the left rail lists the sections in that order: one for
each part of the app, added once it has real pages. A section opens with an
overview, then gives one page per question. The Markdown folders keep their own
order, by kind of question
([documentation-structure.md](documentation-structure.md)): the rail is for
finding a topic, and the folders are for keeping its rules.

## What a page gives the frame

- A `<title>` ending in `- Docs`.
- In `<head>`: `docs-frame.css`, then the page's own CSS, then the three scripts
  in this order: list, rail, frame.
- One `<main>` with one `<h1>`. Each `<h2>` becomes a rail entry; `data-rail`
  gives a heading that changes on screen a steady name.
- A closing `<p class="reference">` linking the Markdown page that owns the rules.
- Its path and name in `list-docs-pages.js`.

A page whose examples restate code is held to the code by a test. For the Top
stories pages,
[explain-top-stories.test.ts](../../services/top-stories/test/explain-top-stories.test.ts)
runs their example day through the real selector. For the planner pages,
[explain-digest-plan.test.ts](../../services/feed-ingest-plan/test/explain-digest-plan.test.ts)
runs their examples and recorded runs through the planner's code. The Summaries
pages take the confidence band thresholds from the planner pages' script, so the
same test holds them. For the Topics
pages,
[explain-topic-pages.test.ts](../../services/track-topics/test/explain-topic-pages.test.ts)
holds their numbers to the topic run's config and runs their examples through its
code. The Kurious pages run the chat's own rules and settings, bundled into
[chat-rules.generated.js](../concepts/curious-chat/chat-rules.generated.js);
[explain-curious-chat.test.ts](../../packages/curious-chat/test/explain-curious-chat.test.ts)
fails when the chat moves on. The Thinkle page marks each number and its example
exchange, and
[explain-thinkle.test.ts](../../services/thinkle/test/explain-thinkle.test.ts)
holds them to the Thinkle settings and the judge's known answers. Regenerate the chat bundle with:

```text
bun run --cwd packages/curious-chat bundle:docs
```

## Design rationale

- The site's tokens, fonts and theme key are linked rather than copied, so the
  docs change with the site, and one theme choice covers both.
- Only the named pages reach the site, so a build reads a fixed set of files and
  nothing reaches readers unlisted.
- Text is set in Manrope, the face of the home page's top stories, so the docs
  read as one family with them; the wordmark keeps the site's own face.
- The scripts are plain scripts, not modules, because a browser will not load a
  module from a file on disk.
- The frame is apart from each page's content, so a page's `<main>` and its
  script can sit inside another frame unchanged.
- The home and the rail follow the order a story passes through the app, so a
  page has one obvious place and a reader knows what came before it. They do not
  follow the Markdown folders, so a reader need not know the kinds of document.
  The order is one list, so regrouping moves no Markdown; past about seven
  sections, group them by stage.

## See also

- [documentation-structure.md](documentation-structure.md) - where each kind of doc lives.
- [repository-layout.md](repository-layout.md) - directory purposes and writers.
- [how-top-stories-are-scored.md](../architecture/publishing/how-top-stories-are-scored.md) - the rules behind the Top stories pages.
- [how-curious-chat-is-put-together.md](../architecture/publishing/how-curious-chat-is-put-together.md) - the design behind the Kurious pages.
