# What the Classification tab draws

**Last Updated**: 2026-12-26

What did the model say the published articles are, and how did that mix move?
`/console/voices/classification/` answers with three panels over one read of the
published `item-health` ledger, where `outcome` is `ok`
(`classificationQuery` in `queries/voices.ts`). The three panels share that
read, so Query and Refresh on any of them answer for all three. Group order,
panel ids and movement direction live in `config/console/voices.json`; the
fewest articles that can state a share is `min_attempts_for_rate`.

## One article per slot

A slot is one run or one UTC day. Inside a slot each article counts once, as its
newest run filed it, so a re-run article does not count twice in a day. Windows of
30 UTC days or more draw by day only; shorter windows offer a by-run or by-day
switch, by run first. A pinned slot holds across all three panels until Escape or
a grain change. The Voices tab's `top-voices` panel draws its slots the same way.

## What each panel stacks

Each bar is 100% of the articles that carry an answer. Articles without one are
counted in the key under the chart, never drawn, so a day with no classifier
answer cannot be mistaken for a class. The key lists kinds and stance sides
largest first over the window.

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

## Design rationale

Shares rather than counts, because the question is what kind of news a day held,
and the article count already moves with the schedule. The key keeps the counts.

Sentiment does not stack neutral. It is the common answer and would leave
positive against negative, the reading the panel exists for, as a thin edge.

A movement colour is shown only where `config/console/voices.json` states a
direction: more positive is read as better, while a larger kind or stance share
is neither better nor worse.

## See also

- [who-supplied-the-day-and-which-feeds-failed.md](who-supplied-the-day-and-which-feeds-failed.md): the Voices and Ranking tabs.
- [console.md](console.md): console route questions.
- [how-the-query-door-answers-a-panel.md](how-the-query-door-answers-a-panel.md): the packed-to-live handoff and panel reads.
- [../../concepts/config/appearance.md](../../concepts/config/appearance.md): the fill colours.
