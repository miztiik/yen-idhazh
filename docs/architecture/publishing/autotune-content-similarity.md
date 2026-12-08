# When two items are one story, and the line that decides it

**Last Updated**: 2026-12-08

Which reports share a card, and which are only linked across days? The
[cluster API](../cluster-stories.md) compares complete headlines and published
summaries using the selected encoder. Assembly projects its result onto the
[published day](layout.md). Browser search uses a separate encoder and does not
decide membership.

```mermaid
flowchart TD
  start["Start each eligible report as its own cluster"] --> pair["Consider a join with at least one report on this digest day"]
  pair --> veto{"Any cross-pair repeats a canonical URL,<br/>is too far apart across days, or clashes on headline figures?"}
  veto -- yes --> apart["Keep apart"]
  veto -- no --> headline{"All cross-pairs match by reduced headline?"}
  headline -- yes --> merge["Merge the strongest valid join first"]
  headline -- no --> title{"Title veto applies?"}
  title -- yes --> apart
  title -- no --> singleton{"Two single reports?"}
  singleton -- yes --> score{"Pair clears merge floor?"}
  singleton -- no --> members{"Weakest allowed pair, centroid and median checks pass?"}
  score -- yes --> merge
  score -- no --> apart
  members -- yes --> merge
  members -- no --> apart
  merge --> pair
```

## The score and the figure veto

The [selected recipe](../cluster-stories.md#execution-boundary) sets
`policy.floor_min`, the normal merge floor. The shared
[membership policy](../../../backend/idhazh/similarity/group_story_window.py)
scores two different canonical URLs by cosine between their full-input
vectors. A matching reduced headline scores 1 instead. When two headlines
reduce to the same words and carry the same number of figures, a disagreement
in their figures refuses the pair before either score can admit it. A figure
missing from one headline does not veto the pair; it goes through scoring.

For a join involving a multi-report cluster, every cross-pair that does not
match by headline must clear `guard_member_min`. Strong agreement on both
the title centroids and the individual title pairs can lower that minimum to
`relax_member_min`. Weak title agreement can veto a join below
`veto_full_ceiling`. If neither title check can run, the ordinary guard
applies. In addition, the full centroids must clear the merge floor and the
middle cross-pair score must clear `match_member_median_min`. If any cross-pair
matches by headline, the centroid can instead clear the median threshold.
The strongest permitted join goes first. After a join, the policy recomputes
the centers and checks proposed joins against every member again.

Assembly can cluster reports from one outlet if their URLs differ. The
[nightly draw](how-the-content-similarity-judge-follows-its-thresholds.md#which-pairs-the-draw-can-take)
samples only cross-outlet pairs containing a report from the reviewed day. It
uses full-input scores and reduced headlines, not the title-vector or
cluster membership decisions. The Judge follows the selected recipe's floor
for sampling but never changes it. `same_story_floor_applied` in the digest's
manifest records what Assembly used; an older day is not regrouped when the
recipe changes.

## The window past midnight

The recipe's `window_hours` limits which earlier editions Assembly reads and
which reports the API can consider at the request's UTC cutoff. The API skips
reports without a usable summary, time or full vector. Cross-day pairs also
have to fit the same window by the reports' own times. Earlier reports can
join a cluster containing a report from this digest day; they are not
clustered independently or rewritten.

## What the reader sees

| Field | Meaning |
| --- | --- |
| `same_story_as` | The anchor of this day's cluster. A folded article keeps its own address, browse entry and search entry. |
| `also_covered_by` | Distinct other mastheads in this day's cluster, not feeds or earlier-day matches. Unassessed articles have no count. Zero is not evidence of exclusive coverage. |
| `covered_by` | Same-day outlet links derived when serving the page, not stored on the digest. Other outlets come first, with the strongest eligible link for each outlet. |
| `also_ran_earlier` | A bounded list of earlier mastheads with the date and address of a matching report. These links never fold a card across days. |

Today's anchor prefers a report eligible for a lead, then uses rank, earlier
run and item ID to break ties. Assembly gives the resulting membership and
lead signals to Top Stories. Top Stories selects leads without reclustering.

The page folds a card only when its anchor is available on the same route
and the reader did not link directly to the folded item. Outlet links use
the dated page and the item's fragment, so a folded or paged card remains
reachable. With `ui.draw_same_story` off, the page draws the original cards
without altering membership or search.

## What the Console measures

[Summaries](console.md#summaries-draws-the-grouping-that-was-published)
reads the accepted [cluster observation](../contracts/ledger-registry.md#cluster-observations)
for each digest day. The observation counts published, assessed and folded
articles; the largest group includes its anchor. An earlier-day link folds
nothing. These are counts of the published result, not measures of whether
the matches were correct.

## Design rationale

Rechecking weak links after each join keeps one strong bridge from being
enough on its own. A separate median check allows differences in
framing without letting a few good scores stand in for agreement across
the cluster. Neither a similar topic nor a high score proves that two
reports describe the same event. A false join hides a different report
behind an anchor; a missed join leaves both cards visible.

## See also

- [../cluster-stories.md](../cluster-stories.md) - job ownership, identity and retry cost.
- [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) - the nightly draw and its evidence.
- [layout.md](layout.md) - the published payload and reader addresses.
