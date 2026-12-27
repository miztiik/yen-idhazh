# What the Classification tab draws

**Last Updated**: 2026-12-27

What did the model say the published articles are, and how did that mix move?
`/console/voices/classification/` answers with five panels over one read of the
published `item-health` ledger, where `outcome` is `ok`
(`classificationQuery` in `queries/voices.ts`). The panels share that read, so
Query and Refresh on any of them answer for all of them. Group order, panel ids,
movement direction and the `top_sections` and `top_tags` counts live in
`config/console/voices.json`; the fewest articles that can state a share is
`min_attempts_for_rate`.

## One article per slot

A slot is one run or one UTC day. Inside a slot each article counts once, as its
newest run filed it, so a re-run article does not count twice in a day. Windows of
30 UTC days or more draw by day only; shorter windows offer a by-run or by-day
switch, by run first. A pinned slot holds across every panel on the tab until
Escape or a grain change. The Voices tab's `top-voices` panel draws its slots the
same way.

## What each panel draws

Except for Tags, each bar is 100% of the articles that carry an answer. Articles
without one are counted in the key under the chart, never drawn, so a day with no
classifier answer cannot be mistaken for a class. The key lists kinds, stance
sides and sections largest first over the window.

1. **`article-kinds` - Article kind.** One part per kind in `config/taxonomy.json`,
   largest at the bottom of each bar. The headline is the share of the window's
   largest kind. Fills come from `chart_segment_fills` in `config/appearance.json`,
   one per kind in taxonomy order.
2. **`article-sentiment` - Sentiment.** Positive at the bottom, negative on top,
   in that order on every bar. Neutral and unclassified are counted beside the
   bars. A retired label is drawn only where the ledger still holds it. The
   headline is the positive share of the positive-or-negative articles.
3. **`article-stances` - Stances.** One chart per active stance axis, headed by
   the question the model is asked, with its pole and decline definitions behind
   the heading. Bars split the articles that took a side, largest at the bottom;
   the headline is the share of all articles that took a side. An axis is
   charted once some slot holds enough sides to state a share; the rest are
   named below with their counts.
4. **`article-sections` - Section.** Bars split the articles filed under a
   section, largest at the bottom. The `top_sections` most used sections in the
   window keep a colour and the rest share one grey part. Unclassified articles
   are counted beside the bars. The headline is the share filed under a section.
5. **`article-tags` - Tags.** One bar timeline for each of the `top_tags` most used
   tags in the window, counting articles, all on one scale. An article with two
   tags counts under both, and one with no tag is counted beside each chart.

Rows written before 2026-12-27 hold no section or tag, so those slots read "Not
recorded" rather than unclassified.

## Design rationale

Shares rather than counts, because the question is what kind of news a day held,
and the article count already moves with the schedule. The key keeps the counts.
Unclassified articles are named only in the key: a mark above the bars (a dot, a
diamond or a strip) was tried and removed.

Sentiment does not stack neutral. It is the common answer and would leave
positive against negative, the reading the panel exists for, as a thin edge.

Sections keep a fixed number of colours because the list will grow and the chart
has five. Tags are counted rather than stacked because an article can carry two,
so their parts would not add up to one bar; one scale lets their heights be
compared across charts.

A movement colour is shown only where `config/console/voices.json` states a
direction: more positive is read as better, while a larger kind or stance share
is neither better nor worse.

## See also

- [who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md): the Voices and Ranking tabs.
- [console.md](console.md): console route questions.
- [how-the-query-door-answers-a-panel.md](how-the-query-door-answers-a-panel.md): the packed-to-live handoff and panel reads.
- [../../concepts/config/appearance.md](../../concepts/config/appearance.md): the fill colours.
