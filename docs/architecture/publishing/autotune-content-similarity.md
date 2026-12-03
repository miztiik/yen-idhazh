# When two items are one story, and the line that decides it

**Last Updated**: 2026-12-03

Which items on a published day are one story, and what line decides it? This page
owns the grouping that runs at build time and the merge line it applies - the score
two items must reach to be one story, `assemble.same_story.floor_min`: a configured
value that only a person edits. The nightly judge, its draw, its two thresholds, its
ledgers and its known-answer pairs are on
[how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md).
The Judge reads the configured floor to aim its upper sample, but decides nothing about
what Assembly publishes.

The shape the decision is written into, and the addresses a reader gets, are in
[layout.md](layout.md).

A day often runs the same story from more than one of our feeds. The published item says so in four fields, all computed at build time from stored full-text vectors, published titles, and (when `assemble.same_story.use_title_vectors` is enabled) ephemeral headline vectors built in memory with the committed local ONNX encoder. The browser never computes this and title vectors are never persisted.

| Field | What it says | What it is not |
| --- | --- | --- |
| `also_covered_by` | How many **other outlets** carried the same story today. | Not `carried_by`, which counts syndication of one address and reads 1 when two outlets write their own piece. Not a count across days - an earlier telling is a name, never a number here. |
| `same_story_as` | The item the page draws for this story. | Not a deletion. The story keeps its address, its browse entry and its month search entry. **Not a link to another day**: a fold onto a card this page does not hold is a fold onto nothing. |
| `covered_by` | Which outlets ran it, **by name**, strongest first (other outlets ahead of the item's own outlet), capped at three. | Not on the committed day. The projector derives it, so a day committed before the names existed still serves them. |
| `also_ran_earlier` | Which outlets ran the same story on an **earlier published day**, with the day and the address. | Not derived and not a fold. It is on the committed item, because a projector sees one day and could not look the name up. |

**Two items become one story down this path, and nowhere else.** `collapse_same_story` in [../../../backend/idhazh/assemble.py](../../../backend/idhazh/assemble.py) is the only thing that writes the grouping fields; `covered_by` is derived from what it wrote. Every rule below the diagram is one of its boxes.

```mermaid
flowchart TD
  start["Every vectorized item (today + 36 h window)<br/>starts as a singleton with a spherical full-text centroid<br/>(plus an ephemeral title centroid when use_title_vectors is on)"] --> pair["Candidate pair (A, B) with >= 1 today item"]
  pair --> veto{"Any cross-pair shares source_url,<br/>exceeds 36 h across days, or clashes<br/>on a headline figure?"}
  veto -- yes --> apart["Refused.<br/>Clusters stay apart"]
  veto -- no --> allhl{"Every cross-pair matches<br/>by reduced headline?"}
  allhl -- yes --> heap["Push onto max-heap.<br/>Merge highest-scoring valid cluster pair first;<br/>tie-break by lowest _strength_order pair"]
  allhl -- no --> tveto{"Both clusters carry title vectors,<br/>full centroid < veto_full_ceiling,<br/>and title centroid < veto_title_below?"}
  tveto -- yes --> apart
  tveto -- no --> relax{"Both clusters carry title vectors,<br/>title centroid >= match_title_centroid_min,<br/>and min(cross title) >= guard_title_pair_min?"}
  relax -- yes --> guardr{"Every non-headline cross-pair<br/>clears relax_member_min?"}
  relax -- no --> guard{"Every non-headline cross-pair<br/>clears guard_member_min?"}
  guardr -- no --> apart
  guard -- no --> apart
  guardr -- yes --> gate{"Any headline + centroid >= match_member_median_min,<br/>OR centroid >= floor_min + median >= match_member_median_min?"}
  guard -- yes --> gate
  gate -- no --> apart
  gate -- yes --> heap
  heap --> update["Update full and title spherical centroids<br/>and re-score neighbors until heap drains"]
  update --> join["One cluster. Today's strongest rank_score is the anchor;<br/>today's members carry also_covered_by, same_story_as, also_ran_earlier"]
  join --> draw{"ui.draw_same_story?"}
  draw -- no --> own["One card per story,<br/>which is the revert path"]
  draw -- yes --> fold["The anchor draws one card carrying the other<br/>outlets by name. Every name links to that<br/>outlet's own story, which still has its address"]
```

Three things the diagram is deliberate about. **The veto is first and nothing below it can overturn it** - a pair of headlines one digit apart is where the score is highest, so a rule that had to outvote the score would lose the case it exists for. **The headline branch sits above the score rather than beside it**: it joins outright, and every other pair is scored. And **the score runs 0 to 1 and its weight is 1.0**, so the floor is a number on the score's own scale and a reader of `config/idhazh.json` can compare the two without arithmetic. Nothing on the diagram deletes: every item keeps its place, its address and its search entry whichever way it exits.

**`also_covered_by` is what a reader sees where no name can be linked.** The item's footer, under the summary, reads `Also covered by N other sources today.` It is a fact about our feed set and never a claim about the world - we know who we read, not who else covered a story. Null prints nothing at all, which is what a day committed before the field existed carries. Where the page has names - a folding card on a reading route - the stack prints instead and this sentence does not, because the names are the more useful answer and printing both would say one thing twice.

**Zero prints nothing either, and that is a decision rather than an oversight.** A sentence saying `Only one of our sources carried this.` would be false about roughly a quarter of the items it sat on. Over the committed days 5,299 items carry a zero against 93 that carry a positive count. A hand read of 2026-09-12 counted about **95 of 356 items - 27 percent - in a cross-source cluster**, where the pass had found 8; so roughly a quarter of the items carrying a zero were on the page more than once. On 2026-09-03 five cards carried a zero about an acquisition that ran thirteen times on the same page, while three other cards on that page said the story was covered twice. **What the reader loses is the genuine signal that a story is an exclusive.** That is a real loss and the trade is deliberate: a signal wrong a quarter of the time is not a signal, and silence is always available. Restoring the sentence requires a measurement of missed same-story pairs; [the recall limitation](#one-headline-two-outlets-and-why-no-threshold-fixes-it) explains why samples found by the current rule cannot establish exclusivity.

**`same_story_as` is drawn, and the fold ships only with three rules that keep every story reachable.** The reading routes reach a story by paging, so a story filtered out of the list is not merely undrawn on the first screen - it becomes unreachable through every reading route while its address still exists. Three rules close that.

- **The anchor's card names the other newsrooms, and every name is a link.** `covered_by` carries the outlet and that outlet's own item id, so a reader who has no link still has a way in. It links to OUR page for that piece - our summary of it, with its own `Read the original` under it - rather than straight out to the publisher: a reader who wanted the publisher's version is one more click away, and a reader who wanted ours has not lost it.
- **A story the reader's own address names is never folded.** `foldedMembers` takes the fragment as an argument and excludes it, so `/<date>/#<item id>` draws that story, pages the stream down to it and focuses it. A publisher name is one of those addresses, which is why pressing one works at all.
- **A story whose anchor is not on this page is never folded either.** A group can straddle two desks, so on a topic route one half of it can be on another page; folding behind a card this page does not draw would take the story off the page with nothing to find it by.

Same-day publisher links include the site prefix and digest date:
`<base>/<YYYY-MM-DD>/#<item-id>`. The home page can omit a folded or paged card
from its initial HTML. A bare fragment would name an absent element and fail
the build. The dated page loads the day and reveals the named story. From the
home page this opens the dated page; from that day's page it changes only the
fragment. The payload and the grouping are unchanged.

**What the reader loses on a false merge, stated.** A story is one click away instead of on the page. That is a real loss and it is the trade the fold makes, on the reasoning at the end of [the headline-rule section](#one-headline-two-outlets-and-why-no-threshold-fixes-it). `ui.draw_same_story` is the revert: default true, and false restores one card per story with no other change. It can be removed once the grouping's false-merge rate has been measured on a published day and found acceptable.

**The card prints names where it has them and a count where it does not**, because the two answer different questions. `covered_by` is capped at three and drops a name this page cannot reach, so it is never the whole of the count; `also_covered_by` is whole, and the card prints the difference as `and N more`. A card that named two newsrooms on a story five outlets ran would be a wrong number, which is the one thing this block exists to avoid.

**The names are derived at read time rather than written onto the committed day**, and that is the reason they work at all. Every committed day already carries `same_story_as` and none of them carries a name list; a new field on `DigestDay` would be empty on every one of them until the day was rebuilt, which never happens. Two readers derive them and both run on every build, so the names are recomputed for every day the site serves: the projector that writes the served copy a browser fetches, and `loadDay`, which reads the committed tree for the stories a prerendered document carries. **Both, or neither** - a document seeded without them would fold a group behind a card with no way out of it until the fetch landed, and `frontend/tests/day-seam.spec.ts` is what holds the two halves to one shape. `coverage_names` in [../../../backend/idhazh/contracts/digest_view.py](../../../backend/idhazh/contracts/digest_view.py) and `coverageOf` in [../../../frontend/src/lib/payload/project.ts](../../../frontend/src/lib/payload/project.ts) are the two implementations, and the same cases are asserted against both so one cannot move without the other going red.

**One entry per outlet, never one per piece.** A group can hold two pieces from one masthead, and `also_covered_by` counts other mastheads only. Other outlets are listed ahead of the item's own outlet so cross-source corroboration never loses a capped slot to a same-outlet fold, while a same-outlet group still links its strongest folded piece under `More from` so nothing disappears behind an empty stack. The order is `rank_score`, strongest first, with an unscored piece last and the item id breaking every tie: a total order, so two builds of one day agree and so do two languages.

**The two names cost 1.92 gzipped bytes a story, which is 0.4 percent of what a served story already weighs.** Measured 2026-09-16 on a developer machine / Python 3.14.2 over the 26 committed days and 9,554 stories: `gzip -9` over the staged projection reads 458.56 bytes a story with the two keys and 456.64 without them. Arithmetic over committed payloads, so the spread is zero by construction. It is the same order as `desk` at +1.16, and it is cheap for the reason the fold is worth having: almost every story carries a null and an empty list, because almost no story is in a group.

**The pager's floor comes off when anything is folded.** `Show N more` counts against the day's own published total rather than the list in hand, because on a reading route the list in hand can be a seed. A fold takes cards off the page that the day's total still counts, so leaving the floor alone would offer a reader stories the pager can never draw. A filter and a hide follow the same rule: a list narrowed on purpose IS the promise.

**Nothing is unpublished.** A grouped item keeps its place in the published order, its address, and its entry in the month search index. Measured 2026-09-01 on the committed 2026-08-30 day: **431 items in, 431 items out**, 5 of them marked as the same story as another.

**A comparison requires two distinct canonical article URLs.** `DigestItem.source_url`
holds the canonical URL supplied by the article producer. The shared eligibility
predicate in `assemble._pair_terms` refuses equal URLs before headline or vector
scoring, for same-day and earlier-day placements alike. Different item ids, desks
or source labels do not turn one article into independent coverage. The refusal
also prevents both placements from entering one cluster through a third
article. A valid comparison with that third article still scores normally; every
published placement keeps its id, address and order. The judge's draw asks the
same question before it counts its population, spends its budget or assigns
shards ([which pairs the draw can take](how-the-content-similarity-judge-follows-its-thresholds.md#which-pairs-the-draw-can-take)).
This does not discover URL aliases, rename sources or remove repeated placements.

**Same-outlet articles cluster under the exact same similarity and veto rules as cross-outlet articles.** Removing the distinct-masthead filter lets assembly collapse same-publisher duplicates (wire repeats across two URLs, multi-feed mastheads such as CGTN, and same-day rewrite pairs) without special-case outlet checks. `also_covered_by` still counts only *other* distinct mastheads on this day (so a same-outlet-only group carries `0` and never inflates corroboration), while `coverage_names` / `coverageOf` keeps folded same-outlet items clickable in the card stack (listed behind any other outlets and labelled `More from` when no other outlet is present) and `also_ran_earlier` links cross-day same-outlet matches behind other outlets. `cross_source_pairs` remains strictly across mastheads so nightly Judge score-pool drift baselines stay comparable across runs.

**The unit of `also_covered_by` is the masthead, not the feed.** `source_id` names a feed, and four of our feeds are one broadcaster's and two are one newspaper's, so comparing `source_id` counts one newsroom as several sources. Measured 2026-09-15 over the twenty-six committed days, that comparison counted one outlet as two sources in **3 of the 43 groups** formed, each printing a corroboration the reader did not have. `outlet_of` returns `source_name`, which is the masthead and separates 143 of our 160 feeds. It deliberately stops there: a newspaper and its business edition are different papers with different desks, so a reader who sees both has two newsrooms rather than one.

**Multi-item clusters use bottom-up agglomerative guarded-centroid clustering with optional ephemeral title vectors, not greedy seeding or single-link chaining.** Every vectorized item (today's items and earlier-day items inside the 36-hour window) starts as a singleton cluster with its spherical full-text unit-vector centroid and, when `use_title_vectors` is enabled and its headline is readable, a parallel ephemeral spherical title centroid built in memory by `assemble.build_title_vectors`. A sparse candidate graph keeps pairs that contain at least one today item and either match by reduced headline or score at least `relax_member_min` when title vectors are active (otherwise `guard_member_min`); rare earlier-to-earlier pairs are evaluated lazily only when a merge involves clusters that already hold earlier items. A max-heap merges the single highest-scoring valid cluster pair at each step, breaking ties deterministically by the lowest `_strength_order` pair, and recomputes the spherical centroids as the sums of member unit vectors. A merge of clusters `(A, B)` is valid only when:

1. At least one of `A` or `B` contains a today item (two earlier-only clusters never merge).
2. Every cross-pair `(a in A, b in B)` passes `_pair_terms` without a hard veto (distinct canonical `source_url`, no headline figure clash, and within `same_story_window_hours` across days).
3. Over the cross-pairs `A x B` (where `centroid` is `cosine_weight` times the spherical cosine between `A` and `B` full-text centroids), either every cross-pair matches by reduced headline (`all_headlines`, score `1.0`), or all of the following hold:
   - **Title veto (when `use_title_vectors` is enabled and every member in both clusters carries a title vector):** if `centroid < veto_full_ceiling` and `title_centroid < veto_title_below`, the merge is refused. A full centroid at or above `veto_full_ceiling` bypasses the title veto so metaphorical or divergent headlines with strongly matching summaries still merge.
   - **Effective pairwise guard floor:** every non-headline cross-pair must clear `guard_member_min`, unless `use_title_vectors` is enabled, every member in both clusters carries a title vector, `title_centroid >= match_title_centroid_min`, and `min(cross_title_scores) >= guard_title_pair_min`, in which case the pairwise guard relaxes to `relax_member_min`. If any member in either cluster lacks a title vector (for example an unreadable non-Latin headline) or `use_title_vectors` is `false`, both the title veto and the relaxation are skipped and the pass falls back cleanly to `guard_member_min`.
   - **Similarity gate:** either at least one cross-pair matches by reduced headline (`any_headline`) with `centroid >= match_member_median_min` (merge score `max(centroid, floor_min)`), or `centroid >= floor_min` with `median(cross_scores) >= match_member_median_min` (merge score `centroid`).

For two singletons, `median == min == centroid == pairwise score`, so a 1-to-1 merge requires pairwise score `>= floor_min` (and passing the title veto when below `veto_full_ceiling`) or matching reduced headlines. Setting `use_title_vectors` to `false` reverts exactly to full-vector agglomerative clustering, and setting `relax_member_min`, `guard_member_min`, and `match_member_median_min` equal to `floor_min` restores strict all-pairs merging. After the heap drains, today's members and earlier-day members are sorted explicitly by `_strength_order` before selecting today's anchor (`mine[0]`) and slicing `also_ran_earlier` to `EARLIER_OUTLETS_MAX`.

**The keeper is the strongest by `rank_score`**, and where two items tie the earlier run wins - a returning reader keeps the item they already saw rather than watching the day swap it for a copy. An item published before `rank_score` existed has none, so it ranks below any scored item.

## The score and the figure veto

**The bar is the cosine times a weight, and it lives in `assemble.same_story`.** The score runs 0 to 1, its weight is 1.0 - refused by a validator if it is anything else - and the full-text and title-vector thresholds sit on that same scale, enforced by validator in three chains: `0.0 <= relax_member_min <= guard_member_min <= match_member_median_min <= floor_min <= veto_full_ceiling <= 1.0`, `0.0 <= veto_title_below <= match_title_centroid_min <= 1.0`, and `0.0 <= guard_title_pair_min <= match_title_centroid_min <= 1.0`. That rule is what keeps the floors meaning something: let the weight be 1.3 and every pair scores higher against an unchanged floor, silently, and the day publishes a merge nobody chose.

| Knob | Ships at | What it governs |
| --- | ---: | --- |
| `same_story.cosine_weight` | 1.0 | Cosine between the two stored int8 vectors. The whole score, which is why 1.0 is its only legal value. |
| `same_story.floor_min` | 0.85 | Minimum pairwise score for two singletons to merge, and minimum spherical centroid cosine for two clusters to merge on vector similarity. |
| `same_story.match_member_median_min` | 0.80 | Minimum median pairwise score across every cross-pair for vector merges, and minimum centroid cosine when at least one cross-pair matches by reduced headline. |
| `same_story.guard_member_min` | 0.75 | Hard minimum pairwise score on every cross-pair between two clusters (except when every cross-pair matches by reduced headline or title relaxation applies). Blocks bridge chaining and centroid drift. |
| `same_story.use_title_vectors` | true | Enables ephemeral build-time headline vectors for title veto and pairwise guard relaxation. Setting to `false` reverts exactly to full-vector agglomerative clustering. |
| `same_story.veto_title_below` | 0.55 | Rejects a merge whose full centroid sits below `veto_full_ceiling` when both clusters carry title vectors and title centroid is below this floor. |
| `same_story.veto_full_ceiling` | 0.88 | Full centroid at or above this bypasses the title veto so divergent or metaphorical headlines with strongly matching summaries still merge. |
| `same_story.match_title_centroid_min` | 0.80 | Minimum title centroid cosine required (together with `guard_title_pair_min`) to relax the pairwise hard floor from `guard_member_min` to `relax_member_min`. |
| `same_story.guard_title_pair_min` | 0.65 | Minimum pairwise title cosine across every cross-pair required before `relax_member_min` may replace `guard_member_min`. |
| `same_story.relax_member_min` | 0.70 | Relaxed full cross-pair floor used in place of `guard_member_min` only when both clusters carry title vectors, title centroid clears `match_title_centroid_min`, and every cross-pair title clears `guard_title_pair_min`. |

**The judge's draw scores its pairs with this same arithmetic** (`assemble.cross_source_pairs`), so the score on a `pair-verdicts` row is the score this floor is applied to. The draw, the thresholds it follows and the rows it leaves are on [the judge page](how-the-content-similarity-judge-follows-its-thresholds.md#what-pair-verdicts-stores).

**A clash of figures is a veto rather than a negative weight.** Two headlines that reduce to the same words, carry the same count of figures, and disagree about one of them are two stories - `Budget 2025` against `Budget 2026`, `25 percent` against `50 percent` - and no similarity anywhere else makes them one. Written as a weight it would sit in a sum, where a high enough score outvotes it, and a pair of headlines differing in one digit is exactly where the score is highest. Over the twenty-six committed days it fires on **1** of 2,317,545 cross-outlet pairs, and that pair scored below the floor anyway.

**One headline carrying a figure the other leaves out is not a clash.** That is two desks choosing differently about a headline, not two desks reporting different facts. On 2026-09-06 one outlet ran `Anak Krakatau eruption suspends flights at Jakarta airport` and another ran the same words with `300 flights` in them; a veto on any unmatched figure refuses that pair, and it is one story. It is the only group over the committed days that the broader rule breaks - 3 such pairs exist and 1 of them clears the floor - so the veto asks for a matching count of figures first. The pair still cannot join at 1.0, because `story_key` refuses an unmatched figure before any value is compared; it is scored like any other pair.

**The veto is read off the same reduced headline the joiner is**, so turning `assemble.group_identical_titles` off takes the veto with it and restores the score-only rule exactly. A revert path that quietly keeps half of what it reverts would be worse than none, so a test asserts both halves.

## What chose 0.94, measured on the cosine alone

Hand labels informed the original 0.94 floor. Every group the pass formed over the eleven committed days was read from the published titles and summaries and marked same-story or not. The whole score is the cosine, so this measured the score branch directly. Measured 2026-09-01 on a developer machine / Python 3.14.2, 3,978 items:

| Threshold | Groups | Items grouped | Largest group | False merges |
| ---: | ---: | ---: | ---: | ---: |
| 0.93 | 30 | 37, 0.93 percent | 4 | **1** |
| 0.94 | 22 | 24, 0.60 percent | 3 | **0** |
| 0.95 | 14 | 14, 0.35 percent | 2 | 0 |
| 0.96 | 11 | 11, 0.28 percent | 2 | 0 |

The one false merge at 0.93 is on 2026-08-30: Ontario's pushback against the lake renaming, folded into a story about a mapping company carrying the renaming out, at a cosine of **0.9317**. Those are two stories, and merging them means the pushback never ran.

**The original floor was the first round hundredth above the highest-scoring pair marked as two stories.** That is how 0.94 was chosen, over the 11 committed days this table covers and the one marked-apart pair they held.

**At the former 0.94 floor, one marked-apart pair cleared the line.** On 2026-09-19 a model labelled 200 holdout pairs from their titles and summaries, including 4 as separate stories. The labels did not come from human review. Recomputed from the committed day payloads at the shipped weights - the whole score on the cosine - those four score **0.9407, 0.9374, 0.9352 and 0.9343**. The highest sat **0.0007 above** 0.94; the other three scored below it.

**The way to firm up the margin is more labels, not a higher number.** To clear every two-story mark the line would have to reach 0.941, which leaves 9 more of the 196 one-story marks apart. A line of 0.95 would clear all four marks and fold ten fewer items in the table above (24 grouped at 0.94, 14 at 0.95). A higher line cannot separate the labels because they interleave: a pair at 0.9406 is marked one story, the pair at 0.9407 is marked two, and a pair at 0.9409 is marked one again.

**The former line also refused some pairs marked as one story.** The same marks hold 196 pairs marked as ONE story. Recomputed the same way, **117 of them score below 0.94**, so those pairs could not join by score alone; a shared headline was the other way to join. This is the other cost of any line, not a count of duplicate cards. Measured 2026-09-19 on a developer machine / Node 24.12.0, over the committed day payloads at the shipped weights; deterministic, so no spread.

**Two cautions on the reading itself.** All four two-story marks come from one news cluster - a lake being renamed by two different companies - so the floor rests on one story rather than on a spread of news. And the sheet was stratified by distance from the line when it was drawn, by the pass's own score, which counts a matching headline as 1.0 (50 pairs well below the line, 49 just below, 51 just above and 50 well above), so `1 of the 101 pairs at or above the line is two stories` is a rate over the sample and not over a day's pairs.

**The two errors are not equal.** A missed group shows a reader the same story twice. A false merge puts a different story behind another card, where the reader may not know to look.

**`assemble.same_story.floor_min` is not comparable to `assist.similarity_floor`.** That one scores a reader's query against an item and this one scores two items against each other; the two distributions are different shapes, and reading one number against the other is how a threshold gets set from the wrong evidence.

**The configured line is now 0.85, down from 0.94.** All four recorded marked-apart scores clear 0.85, with the highest **0.0907 above** it. These are score comparisons, not evidence of four folds: outlet and URL eligibility, the headline rules, and the cross-pair guard, median and veto checks still govern grouping. The 0.94 readings above describe the former line, not the result of running the new line on old days.

`backend/idhazh/stages/assemble.py` reads `settings.app.assemble.same_story` from `config/idhazh.json`. The run records the value in `same_story_floor_applied`, so a committed `run.json` says which floor grouped its day; a run committed before the field existed carries none. Judgement compares the labelled pairs with the current config, not that historical run value. Changing the setting does not regroup already committed days.

**The Judge samples the configured line; it does not set it.** At preparation it reads
`settings.app.assemble.same_story.floor_min` and centers the upper band on that exact
score, with the learned lower threshold as its other reference. When it repairs an
older digest, this setting can differ from `same_story_floor_applied` in that digest's
`run.json`. The manifest describes what grouped the published digest; the verified
[`draw_sampling` declaration](how-the-content-similarity-judge-follows-its-thresholds.md#saved-draw-and-feedback)
describes what the Judge sampled in this attempt. `merge_floor_support` says how many
comparable score-only pairs the Judge could read on either side. It says nothing about
which historical pairs were folded. Assembly reads neither cell and does not apply the
learned upper threshold, the reporting cutoff or any Judge advice.

**What is not decided.** Whether the hand marks should become a live floor that refuses to apply a line at or below the highest pair marked as two stories, rather than a number copied into config. That rule would have refused the former 0.94 as well as the current 0.85, but all four marks it would rest on come from one news cluster.

## What the Judgement page draws from the holdout labels

The Judgement page of the console draws the margin above: the line minus the highest score among the pairs marked as separate stories, and how many pairs marked as one story sit below the line. The line is `assemble.same_story.floor_min` from the committed config, and the route's build-time `load` scores every labelled pair itself (`frontend/src/routes/console/judgement/`, `frontend/src/lib/console/holdout.ts` and `frontend/src/lib/server/content-similarity-holdout.ts`).

**The page scores the marks because nothing else has.** No run scores these pairs. They are marks rather than judged pairs, and nothing writes a score for them anywhere, so this is the first derivation and not a second opinion about one. A judged pair is the opposite case - its score is already on its row, and recomputing that in a page would be two verdicts about one number.

**The marks are a ledger read over a reach.** A person saves each labelling with `backend/utilities/sample_sheet.py --harvest`, as one file under `state/raw/content-similarity-judge/holdout-pairs/` for the day the marks were made, and the gardener packs it under `state/compact/content-similarity-judge/holdout-pairs/` ([label-the-similarity-holdout.md](../../how-to/label-the-similarity-holdout.md)). The page reads packed days only, `similarity.holdout_reach_days` UTC days back from the day it is about - 730 in `config/idhazh.json` - and no further. So the read stays one size however long the ledger grows (Guardrail #12): a new mark reaches the panel once the gardener has packed its day, and a mark older than the reach stops counting until somebody harvests it again. The marks' compaction may not delete a day inside the reach, and the gardener's loader refuses one that would. **A pair marked again is read once, with its newest mark.** Packing a day keeps one row for each pair of addresses, the one with the newer `marked_on`, and the page applies the same rule across the days of the reach, so a corrected mark replaces the one it corrects rather than counting beside it.

**It measures the line, not the judge.** A mark carries no verdict and no model is called. A score at or above the line clears the score check; the panel does not replay grouping. How well the judge agrees with independent annotations is a different measurement, which [the offline evaluation procedure](../../how-to/evaluate-content-similarity-judge.md) owns. The marks are also not the judge's known-answer pairs: the marks check the line, and [the known-answer pairs](how-the-content-similarity-judge-follows-its-thresholds.md#the-known-answer-pairs) check the judge.

**Counts, and never one rate.** With 196 of the 200 marks on one side, always answering "one story" scores 98 percent and measures nothing. So the panel reports each count beside the population it came from - how many of the pairs marked apart sit at or above the line, and how many of the pairs marked as one story sit below it - and keeps the two directions of a mistake apart: a missed group shows the reader one story twice, and a false merge hides one of them.

**A mark the published days cannot answer for is counted, never drawn as a pass.** Retention deletes published days the marks still name, and a mark can name an article that carries no vector. The panel says how many marks it could not check and why, because a blank dot would say the margin is fine.

**One term is reproduced and two overrides are not.** The panel computes `cosine_weight * cosine`, which is exactly what the floor is applied to. It does not reproduce the two overrides in `_pair_terms`: a matching reduced headline joining at 1.0, and a clash of figures refusing outright. Neither is a function of the line - they fire or they do not whatever the floor is set to - so neither can move the margin the panel measures, and counting them would credit the line with a merge it did not make.

**What that costs the reader, stated.** A pair somebody marked apart whose headlines reduce identically would be merged at 1.0 whatever the line is, and the panel would show it sitting harmlessly below the rule. None of the four marked-apart pairs is such a pair today: all four score below 1.0 on their words, and none of them clashes on a figure either. That is a reading of today's file and not a property of the design, so it is the thing to re-check when a mark is added.

## One headline, two outlets, and why no threshold fixes it

The vector pass alone leaves the same story on the page several times. One obituary headline appeared five times on 2026-08-25 from five different feeds, and on 2026-09-03 one acquisition ran five times under two spellings of its price.

**The cause is what the vector is built over, not the number it is compared against.** `embed.text_for` encodes `f"{title}. {summary}"`, and the summary is our own model's prose about one article. Measured 2026-09-14 with the committed tokenizer over 75 items of the 2026-09-13 day: the headline is a median **16 tokens** and the whole string a median **121**, so the summary is **87 percent of what the encoder reads** and the headline is about one part in eight. The encoder mean-pools over every token, so the event contributes roughly an eighth of the vector. Two outlets writing the same story produce two different articles, so our summariser produces two different summaries, so the comparison is dominated by the one part guaranteed to differ. Coverage is not the problem either: 9,351 of the 9,353 committed items carry a vector.

**No threshold fixes it, and that is measured rather than argued.** Over the 53 cross-source pairs on the committed days whose headlines match once case and spacing are set aside, the stored vectors score: min **0.7298**, median **0.9177**, max **1.0000**. The former floor of 0.94 catches 19 of the 53. In that comparison 0.88 would catch 39 of them and admit 730 other-story pairs, and the highest pair marked as two stories in the 2026-09-19 hand marks sits at **0.9407** - above both that median and the former floor. The two populations overlap, so the number alone does not separate them. Measured 2026-09-14 on a developer machine / Python 3.14.2, 25 committed days, 9,353 items, 2,300,847 cross-source pairs scored; the counts are deterministic and have no spread.

**So a second joiner runs beside the vector one: two items are the same story when their reduced headlines are identical.** It has no threshold, because a string is equal or it is not. It sits under `assemble.group_identical_titles`, default on, and turning it off restores the vector-only rule exactly.

**The reduction is a source constant and deliberately not a config value.** It defines the key rather than tunes it, and a key rule a config can change would break `build_day`'s promise that rebuilding a day reaches the same groups. `story_key` applies NFKC, case-folds, turns every non-word character into a space and collapses runs of spaces. It does **not** strip accents and does not restrict itself to Latin letters: `[a-z0-9]+` over a lower-cased string - which is what `tag.normalise` does for its own, different job - reduces two unrelated Devanagari headlines to the same empty string and would join them, and an accent-blind reduction finds the same 57 cross-source pairs over the committed days and not one more, so the risk buys nothing. A headline that reduces to nothing, and the `Untitled item` fallback, both refuse to key at all.

**Numbers come out of the words and are compared separately**, because the two need different rules. The words have to match exactly. A number only has to agree to the coarser of the two precisions it was written with, and a scale word is read into the value rather than left among the words. A desk that writes `2 million` is not claiming to know the next six digits; a desk that writes `2,000,035` is. So `$12.9 billion`, `$12.93 billion` and `$13 billion` are one acquisition, and `$12.9bn` is the same headline as `$12.9 billion`. What it refuses is the pair written to the same precision and different inside it: `25 percent` against `50 percent`, `Budget 2025` against `Budget 2026`, `7 dead` against `70 dead`, and `100` against `104` - because a trailing zero is a written digit, so `100` claims three of them.

**That rule is bounded by the words around it, which is why it is safe.** A number is only ever compared against a headline that is otherwise identical word for word, so the question is never "are these two numbers close" - it is "did two desks write one sentence and round one figure differently". Measured 2026-09-14 over the twenty-five committed days, it admits **12 cross-source pairs** the exact-digit rule refused and **every one of them is the same acquisition**. No false merge, and the 42 groups the exact rule already found are unchanged. Two decimal places are not a reason to print one story twice, and the corroboration claim survives because a genuine disagreement - a different figure at the same precision - still refuses.

**A matching headline does not lift the vector gate.** It decides that two items are the same story; it does not decide that an item with no vector may be grouped. That item stays out, as it always did.

**The headline rule and the score are checked across every cross-pair, and that is load-bearing.** Equality is transitive on its own and a score is not, so their union is not either. Scoring a candidate only against one member would chain a group through whichever of the two happened to fire - A and B share a headline, B and C clear the floor, A and C fall below `guard_member_min`, and single-link would publish all three as one story. Every cross-pair in a merge must clear `guard_member_min` (unless every cross-pair matches by reduced headline), a partial headline match still requires `centroid >= match_member_median_min`, and one vetoed cross-pair refuses the whole merge for the same reason.

**Two classes of headline would break this, and neither fires on today's evidence.** The first is a headline that names no event - a round-up, a live blog, a branded column - where two outlets can share a title and carry different stories. All 42 cross-source same-headline groups on the committed days were read by hand and every one is a genuine same story; the shortest headline that groups is seven words. The second is a headline that repeats on a schedule. Of 9,333 distinct source-and-headline pairs, **12** repeat across days, and none of them is an editorial slot: they are extraction failures such as `article fails to load due to technical issues`, all within one source, which the across-sources rule already refuses, and empty titles, which the reduction already refuses. Both counts are of the committed days as they stood on 2026-09-14 and are re-measurable rather than permanent.

**What is still unmeasured is recall.** Every number above starts from pairs found *by* matching headlines, so it says nothing about same-story pairs whose headlines differ. Ephemeral build-time headline vectors now run alongside the full-text vectors and reduced-headline matcher under `assemble.same_story.use_title_vectors` to veto borderline same-entity different-event merges and relax `guard_member_min` down to `relax_member_min` when headlines strongly agree, while full recall across genuinely different headlines still requires a blind hand-label of same-day cross-source pairs drawn without consulting titles.

**What the headline rule changes, replayed through the shipped pass over every committed day.** Both cases call `collapse_same_story`; the only difference between them is the flag, so this is a measurement of the code rather than of a description of it. The unit here is a group, not a pair - a group of five is ten pairs - so these counts are not the 53 above. Measured 2026-09-14 on a developer machine / Python 3.14.2, 25 days, 9,353 items, floor 0.94; the pass is deterministic and the counts have no spread.

| | One-headline cross-source groups | Of those, still apart | Groups formed | Items in a group | Largest group |
| --- | ---: | ---: | ---: | ---: | ---: |
| Vectors only | 42 | **27** | 65 | 138 | 4 |
| With the headline rule | 42 | **1** | 84 | 183 | 6 |

Nineteen more groups form and 45 more items sit in one. The obituary that ran five times on 2026-08-25 from five feeds is one group of five with the rule on. The largest group the pass forms is one acquisition at six, and it only reaches six because the rounding rule folds three spellings of its price.

**Under that former 0.94 all-pairs pass, the one that stayed apart was the cross-pair rule refusing, not the headline rule failing**, and it was read. On 2026-08-31 two outlets share a headline about the lake renaming, but one of them had already joined a third item on its vector, and the newcomer did not clear the bar against that third item. The group that formed was correct and the item left out remained a story the reader still received.

**The headline rule adds groups, and three things pay for the risk.** It leans the other way from the floor - it adds groups rather than withholding them - and because the collapse is drawn, a false merge costs a reader a story they cannot see is missing. The names are one: a folded story is behind a pill rather than behind nothing, so the cost is one click and not the story. `ui.draw_same_story` is the second: the revert is a config edit. The third is that the measurement is still owed - the recall of this pass on a published day - and until it is taken this paragraph is the standing statement of what is being risked rather than a claim that it is small.

## What it costs the runner

The pass builds a sparse candidate graph over all pairs containing at least one today item (quadratic in the day's item count, retaining only pairs at or above `guard_member_min` or matching by reduced headline) and then drains a pure-stdlib `heapq` max-heap over the sparse cluster graph. Measured 2026-12-02 on a developer machine (Windows 11 / Python 3.14.10) across the 12 committed days from 2026-11-21 to 2026-12-02 (4,321 items, 36-hour cross-day window open): **136.74 s total, averaging 11.4 s per day** (12.27 s on 388-item 2026-11-24 and 3.26 s on 134-item 2026-12-02), against 142.31 s for strict all-pairs on the same engine. Earlier single-pass timings taken on 2026-09-01 (developer machine / Python 3.14.2, at 0.94 without the cross-day window) were 10.5 s on 731 items (2026-08-24), 3.6 s on 431 items (2026-08-30) and 0.5 s on 147 items (2026-08-23). The assemble job's timeout is 20 minutes and the month index rebuild beside it takes 88 to 122 milliseconds, so this stays under two percent of the stage budget.

It compares int8 vectors directly rather than decoding them. `embed.dequantise` divides by the quantisation scale and then normalises, so the scale cancels and the angle between two stored vectors is the angle between the unit vectors they decode to - a test asserts that rather than leaving it as a claim.

**Ephemeral title encoding adds 12 to 14 seconds per day and zero persisted bytes.** `stages/assemble.py` instantiates one `Embedder` per assemble run (sharing the 0.73 s ONNX session load with `build_embeddings`) and encodes distinct readable headlines across today's fragments and the 36-hour earlier-day window into float unit vectors kept only in memory. Measured 2026-12-02 on a developer machine (Windows 11, 12-core Intel CPU, Python 3.14.10, `onnxruntime 1.29.0`): **11.81 s** for 895 headlines on `2026-12-02` plus two earlier days (13.20 ms/headline) and **14.00 s** for 1,179 headlines on `2026-11-24` plus two earlier days (11.88 ms/headline) - roughly ten times faster per item than full `title. summary` encoding (138 ms/item) because headlines average 16 tokens instead of 121. Nothing is written into `digest.json` or `DigestRunFragment`, and setting `use_title_vectors` to `false` skips the title-encoding call completely.

**The headline rule added 0.5 percent and the readings above stand.** It costs one reduction per item before the pass, which is linear, and inside the pass it is a dictionary lookup and a string comparison that runs *instead of* the cosine whenever it matches. Measured 2026-09-14 on a developer machine / Python 3.14.2 as seven alternating rounds inside one process on 2026-08-24, the largest day: **11.601 s with the vector rule alone, 11.664 s with both, a difference of 0.064 s**. Alternating the cases is what makes that number readable - this box's own run-to-run spread on the same day is 10.8 to 17.5 s, so a between-run comparison could not have seen a difference this size, and an A-against-B inside one process cancels the box instead.

**The 36-hour window added 8.1 s on the largest day, which is 55 percent.** Measured 2026-09-16 on a developer machine / Python 3.14.2, five alternating rounds inside one process on 2026-08-24 - 731 items, plus the 147 of 2026-08-23: **median 14.8 s closed against 22.9 s open**, the closed case spanning 12.7 to 18.0 s and the open case 22.4 to 34.2 s. Alternating the two cases is what makes that readable: this box's own run-to-run spread on one day is wider than the difference, so a between-run comparison could not have seen it. Reading the window as squaring the whole population would predict four times the pairs; what it actually adds is today's items times the earlier day's, and the earlier day was a fifth the size. The assemble job's timeout is 20 minutes, so 23 s is **1.9 percent of the budget the stage spends**, and the number to watch is a pair of large days back to back rather than this one.

## The window past midnight

A story that breaks at 23:00 and is picked up at 07:00 is one story, and a day boundary is an accident of the calendar. `assemble.same_story_window_hours`, committed at 36, is how far apart two stories may have appeared and still be one.

| What the window does | What it does not do |
| --- | --- |
| Lets a story on this day pair with one on an earlier published day, on the hours between the two stories' own times. | Group two earlier days with each other. A published day is finished; the pass reads it and never re-decides it. The judge's draw leaves such a pair out too ([why](#design-rationale)). |
| Bound the read. `stages.assemble._earlier_days` opens `ceil(hours / 24)` days by date arithmetic - two at 36 - so the cost is the same on the thousandth day as the third (Guardrail #12). | Bind a pair inside one published day. Those are scored exactly as they were, which is what makes `0` an exact revert rather than an approximate one. |
| Record the match on the NEWER story, as `also_ran_earlier`. | Fold anything. Today's story keeps its card, its place in the order and its anchor. |

**A cross-day match is a name in the stack and never a fold.** `same_story_as` still means this day's own anchor, because folding today's page onto a card it does not hold would leave the reader with nothing to open. What today's story gains is `also_ran_earlier` - up to `EARLIER_OUTLETS_MAX` mastheads, each with the day it ran and the address on that day - and the card prints them as more names in the same `Also covered by` stack, each saying which day and linking to that day's page.

**The masthead is carried on the item rather than looked up.** `covered_by` is derived at projection time because a day's own grouping is in its own payload; an earlier day's is not, and a projector that can see one day would silently drop a name it had to fetch from another. So the three fields a pill needs - the day, the address and the masthead - are on the committed item.

**`also_covered_by` still counts this day's outlets and nothing else.** It is what the card's `and N more` remainder is worked out from, so a count that grew across days would make the remainder lie. The earlier outlet is a name, not a number.

## The grouping runs before the lead block, and that order is fixed

Two passes read the finished day inside `assemble.build_day`: the grouping and the leading stories. The grouping runs first; the leading stories ([../sources/discovery.md](../sources/discovery.md#a-second-order-over-the-same-day-the-leading-stories)) are chosen over what it produced. The reason is that the grouping decides which item of a group a reading surface would draw, so the block is picked over the day as the reader will see it rather than over one that is annotated a line later.

**The order changes nothing today, and that is measured rather than assumed.** The grouping writes `also_covered_by`, `same_story_as` and `also_ran_earlier`. Lead selection reads `also_covered_by` as one weighted term whose weight, `ui.lead_also_covered_weight`, ships at 0.0, and it reads neither of the other two. So the order is invisible while that weight is 0.0, and it becomes a rule the day the weight is raised: a block chosen before the grouping would score every story's corroboration as zero. Rebuilding both passes in each order over the eleven committed days - 4,086 items, 2026-09-01, a developer machine / Python 3.14.2 - gives the identical block on every day. Ten of the eleven produce no block at all, because a lead may only run on the feed's own clock and `time_source` landed on 2026-08-31; the one day that does produce a block holds five leads over eight groups, and **none of the five is a collapsed item and no group holds two of them**.

**What is still not a rule.** Nothing forbids a lead being a story the grouping folded, or two cross-outlet members of one group both leading - the source cap catches only same-source repeats. The first leaves no dead link: the block is resolved against the list the page holds, which is the list after the fold, so a folded lead is not in the block at all. The block is one entry shorter and the story is still behind the anchor's pill, which is the trade the fold makes everywhere else. The second would print one story twice at the top of the page, which is what the block exists to avoid, and it has never fired on a committed day. Both are rules to write when the first day produces one.

## Design rationale

**Bottom-up agglomerative guarded-centroid clustering replaces both strict all-pairs and single-pass greedy seeding.**
Two prior approaches left major multi-outlet stories fragmented:

- **Strict all-pairs (`floor_min = 0.85`)** forced every pair inside a `k`-article story to clear `0.85`, splitting major events into disconnected pairs whenever two outlets framed different angles of the same event.
- **Single-pass greedy seeding (`floor_min = 0.85`, `member_floor_min = 0.82`)** walked items in `rank_score` order. When two high-ranked tellings sat just below `0.85` (or had one edge below `0.82`), they seeded separate clusters before bridging outlets arrived, permanently splintering the story. On `2026-12-02`, the committed greedy run split the Warren Buffett obituary into an 8-item cluster, a separate 2-item cluster, and isolated singletons (`6` clusters, `17` folded cards, largest `8`).

Bottom-up agglomerative clustering merges the strongest cluster pair first regardless of `rank_score` order, eliminating seed-order fragmentation. Splitting pairwise checks into `match_member_median_min = 0.80` and `guard_member_min = 0.75` lets a cluster tolerate occasional pairwise summary divergence while enforcing bulk agreement across cross-pairs and blocking bridge chaining and centroid drift. Measured 2026-12-02 on a developer machine (Windows 11 / Python 3.14.10; deterministic replay, zero spread) with the 36-hour cross-day window open:

| Span and mode | Clusters | Size-2 share | Folded items | Largest cluster | Guard or veto violations | Min non-headline edge |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 11 days (`2026-11-21` to `2026-12-01`, 4,187 items) - strict all-pairs (`0.85 / 0.85 / 0.85`) | 202 | 72.8 percent (147) | 304 | 7 | 0 | 0.8508 |
| 11 days (`2026-11-21` to `2026-12-01`, 4,187 items) - agglomerative guarded-centroid (`0.85 / 0.80 / 0.75`) | 192 | 59.4 percent (114) | 431 | 31 | 0 | 0.7526 |
| 11 days (`2026-11-21` to `2026-12-01`, 4,187 items) - agglomerative + ephemeral title vectors (`0.55 / 0.88 / 0.80 / 0.65 / 0.70`) | 186 | 58.1 percent (108) | 427 | 32 | 0 | 0.7196 |
| 12 days (`2026-11-21` to `2026-12-02`, 4,321 items) - strict all-pairs (`0.85 / 0.85 / 0.85`) | 212 | 71.7 percent (152) | 321 | 7 | 0 | 0.8508 |
| 12 days (`2026-11-21` to `2026-12-02`, 4,321 items) - agglomerative guarded-centroid (`0.85 / 0.80 / 0.75`) | 196 | 58.7 percent (115) | 454 | 31 | 0 | 0.7526 |
| 12 days (`2026-11-21` to `2026-12-02`, 4,321 items) - agglomerative + ephemeral title vectors (`0.55 / 0.88 / 0.80 / 0.65 / 0.70`) | 190 | 57.4 percent (109) | 452 | 32 | 0 | 0.7196 |

Over the 11-day span, agglomerative guarded-centroid folds **127 more cards (+41.8 percent vs strict all-pairs)** and cuts the size-2 cluster share from 72.8 percent to 59.4 percent with zero guard or veto violations. Adding ephemeral title vectors (`veto_title_below = 0.55`, `veto_full_ceiling = 0.88`, `match_title_centroid_min = 0.80`, `guard_title_pair_min = 0.65`, `relax_member_min = 0.70`) further trims the 12-day size-2 share from 58.7 percent to 57.4 percent with zero false merges and zero guard or veto violations:

- On `2026-12-02`, title relaxation consolidates all **13** straight Warren Buffett obituaries into one cluster (up from 11 under full vectors alone and 8+2+singletons under committed greedy `0.85/0.82`), pulling in two obituaries whose weakest full-text pair sat at `0.7196` and `0.7205` with title centroids `0.9341` and `0.9286`, while keeping the separate Greg Abel succession story out (`full_centroid = 0.8206`, `title_centroid = 0.4541`).
- On `2026-11-24`, the main Nvidia CEO reinstatement cluster moves cleanly from 31 to 32 (adding a timeline recap of the same reinstatement) while every distinct sub-story (congressional hearing scrutiny, Megaspeed trade blacklist, Nvidia share slide, Asian market rally, and personal stock-gain reporting) stays separated.
- On `2026-11-27` and `2026-11-29`, title relaxation unites two Trump-defends-Huang pairs into one 4-item cluster while the title veto splits an ECB interest-rate macro explainer (`full = 0.8569`, `title = 0.4006`) out of the ECB leadership appointment cluster and separates opposite central-bank rate calls (`full = 0.8601`, `title = 0.5397`).
- Over the 200 committed holdout pairs, **0 of 196** same-story marks fall below `veto_title_below = 0.55` (minimum `0.5625`, 5th percentile `0.6620`, median `0.8963`). The 4 marked-apart Lake Ontario renaming pairs (`0.9343` to `0.9407`) score `0.8217` to `0.9457` on titles (and the `2026-08-30` Ontario pair at `0.9317` scores `0.7824`), confirming that MiniLM title vectors separate divergent event framing rather than single-entity swaps inside near-identical headlines.

**Ephemeral title vectors are isolated from the nightly Judge and persisted schemas.** Title vectors never enter `DigestDay`, `DigestRunFragment`, `RunManifest`, `assemble._pair_terms`, or `assemble.cross_source_pairs`. Keeping `cross_source_pairs` strictly on the stored int8 full-text vectors and reduced-headline rules ensures nightly Judge sampling, `pair-verdicts`, `threshold-history`, and the Judgement Holdout page stay completely invariant whether `use_title_vectors` is on or off. Setting `use_title_vectors` to `false` reverts assembly identically to full-vector agglomerative clustering with zero persisted-payload migration.

**Including same-outlet articles in assembly clustering removes special-case outlet filtering while keeping corroboration counts honest.** Measured 2026-12-03 on a developer machine (Windows 11 / Python 3.14.10; deterministic replay, zero spread) across the 12 full committed days from `2026-11-21` to `2026-12-02` (4,661 items, 36-hour window, ephemeral title vectors enabled): assembly forms **224 clusters** (59.4 percent size-2, **513** folded items, largest 32), including **21 same-outlet-only clusters** (22 folded duplicates such as multi-feed wire repeats and same-day rewrite pairs) and **39 cross-day same-outlet links**, with **0** unreachable folds across every projected `DigestView`. `cross_source_pairs` remains cross-outlet so nightly Judge score-pool drift baselines and threshold history stay invariant.

**Pure stdlib sparse-heap implementation over external clustering libraries.** Because the merge gate enforces custom domain invariants on every candidate merge (cross-day `today` presence, canonical URL and headline-figure vetoes, partial headline matching, and dual median/guard floors), standard dense hierarchical clustering libraries cannot express the predicate without re-evaluating it in Python anyway. Building a sparse candidate adjacency graph over pairs clearing `guard_member_min` (or matching headlines) with a stdlib `heapq` max-heap and lazy `earlier x earlier` pair caching adds zero dependencies to `pyproject.toml` and runs in 136.74 s across 12 days (11.4 s/day average). Setting `match_member_median_min` and `guard_member_min` equal to `floor_min` is the exact config revert to strict all-pairs merging.

**The score-only merge floor is an Assembly setting, not a learned Judge bound.**
The [saved draw declaration](how-the-content-similarity-judge-follows-its-thresholds.md#saved-draw-and-feedback)
carries the prepared value into the Console for that attempt. Older attempts do not
acquire a floor from the current settings. This lets a reader compare sampled scores
with the decision the Judge was checking without mistaking it for a learned estimate
or changing the publication rule.

**Saved model identities are open: a reader checks the recorded spelling, never today's model list.** The judge's saved rows (`pair-verdicts`, `threshold-history` and the runner report) record the scorer and the judge model as a slug, the lowercase letters, digits and single separating hyphens that configured model IDs use. A valid new model configuration therefore needs no edit to a saved-data model list, and a row written under retired weights stays readable without being relabelled. A reader never loads today's selected model file to decide whether an older identity is allowed; it keeps each recorded ID and its provenance. What stays required is that a judged pair row's four stamp columns (judge model, prompt, grammar and judge policy) arrive together or not at all, and that rows read by different instruments are not mixed: [the judge page](how-the-content-similarity-judge-follows-its-thresholds.md#the-evidence) says which rows count as evidence. The judge policy version and the three verdict words stay fixed in code. The contract and cross-language checks are in [the schema guide](../contracts/schemas.md).

**The judge's draw meets only pairs that hold one of the day's own stories.** The grouping pass places the day's stories against the window and never weighs two earlier-day stories against each other, so a pair of two of them cannot change what publishes, and it already had its turn the night the later of the two was new. Drawing it again mostly repeats a judgment: over the 14 nights 2026-11-03 to 2026-11-16, counting each pair once a night from the pair rows filed on those nights, 813 of the 1,117 drawn pairs of two earlier-day stories (73 percent) had already been filed on an earlier night of that span, against 0 of the 767 drawn pairs that held one of the day's own stories. The guard sits in `assemble.cross_source_pairs` beside the other refusals, so the grouping pass is untouched and a window of 0 is still the same-day pass. What it gives up: a story added to the day after the council has read it is never drawn against the stories it shared the day with. Remembering judged pairs from the ledger instead would leave in the pool the earlier-day pairs that were never judged. The draw itself is on [the judge page](how-the-content-similarity-judge-follows-its-thresholds.md#which-pairs-the-draw-can-take).

## See also

- [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) - the nightly judge: its draw, thresholds, ledgers and known-answer pairs.
- [llm-council.md](llm-council.md) - the venue that hosts the judge, and the tenant list it is registered in.
- [layout.md](layout.md) - the published shape this decision is written into, and the addresses a reader gets.
- [../../how-to/label-the-similarity-holdout.md](../../how-to/label-the-similarity-holdout.md) - how a hand mark is drawn, read and harvested, and why it is read off the summaries rather than the headlines.
- [../../concepts/placement.md](../../concepts/placement.md) - the one order a day publishes, and the frame a person set over its head.
- [../../concepts/digest.md](../../concepts/digest.md) - what a reader is told about a folded story.
- [../sources/freshness.md](../sources/freshness.md) - where an item's id comes from, which is what lets a later run recognise what an earlier one published.
- [../contracts/schemas.md](../contracts/schemas.md) - the saved shapes of the judge's rows and the hand marks.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #10, which is why every number here carries its conditions.
