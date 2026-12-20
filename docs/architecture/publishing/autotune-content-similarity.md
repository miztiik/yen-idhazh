# When two items are one story, and the line that decides it

**Last Updated**: 2026-12-20

Which reports share a card, and which are only linked across days? The
[cluster API](../cluster-stories.md) compares complete headlines and published
summaries using the selected encoder. Assembly projects its result onto the
[published day](layout.md). Browser search uses a separate encoder and does not
decide membership.

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "sans-serif", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f8fafc", "clusterBorder": "#94a3b8", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TD
  START["Admit eligible window reports and scale local k-neighbor hubness"] --> PAIR["Consider a join with at least one report on this digest day"]
  PAIR --> ELIGIBLE{"Distinct canonical URLs, valid cross-day gap,<br/>and no reduced-headline figure clash?"}
  ELIGIBLE -->|"No"| APART["Keep apart"]
  ELIGIBLE -->|"Yes"| HEADLINE{"All cross-pairs match by reduced headline?"}
  HEADLINE -->|"Yes"| MERGE["Merge the strongest valid join first"]
  HEADLINE -->|"No"| STAGE1{"Stage-1 CSLS floor, title check,<br/>centroid and median pass?"}
  STAGE1 -->|"No"| GREY{"Stage-2 enforce rescue in<br/>[candidate_floor, floor_min)?"}
  STAGE1 -->|"Yes"| GUARDS{"Same-outlet margin, event-anchor checks,<br/>and pairwise diameter bounds pass?"}
  GUARDS -->|"No"| APART
  GUARDS -->|"Yes"| STAGE2{"Auto-accepted >= auto_accept_ceiling,<br/>or Stage-2 witness check passes?"}
  STAGE2 -->|"No"| APART
  STAGE2 -->|"Yes"| MERGE
  GREY -->|"Yes"| MERGE
  GREY -->|"No"| APART
  MERGE --> PAIR

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#161e2e;
  classDef decision fill:#ecfeff,stroke:#0e7490,stroke-width:1.5px,color:#164e63;
  classDef yes fill:#f0fdf4,stroke:#166534,stroke-width:1.5px,color:#14532d;
  classDef no fill:#fef2f2,stroke:#991b1b,stroke-width:1.5px,color:#7f1d1d;

  class START,PAIR stage;
  class ELIGIBLE,HEADLINE,STAGE1,GUARDS,STAGE2,GREY decision;
  class MERGE yes;
  class APART no;

  linkStyle 3,4,7,9,11,12 stroke:#15803d,stroke-width:1.5px;
  linkStyle 2,6,8,10,13 stroke:#dc2626,stroke-width:1.5px;
```

## The score and the figure veto

The [selected recipe](../cluster-stories.md#execution-boundary) sets
`policy.floor_min`, the normal merge floor. Across windows with at least
`policy.hubness_k + 2` distinct canonical URLs and a positive
`policy.hubness_weight`, the cluster path applies Cross-domain Similarity
Local Scaling (`adjust-story-hubness.ts`) before comparing against the floor:
`csls(x, y) = cos(x, y) - hubness_weight * ((r_k(x) + r_k(y)) / 2 - window_mean_r_k)`,
clamped to `[-1, 1]`. Each item's `r_k(x)` averages its top-`k` cross-URL
neighbors while skipping near-identical clones at or above
`policy.uncorroborated_merge_ceiling`, penalizing generic beat hubs without
penalizing wide multi-outlet syndication of one event. A matching reduced
headline scores `1` instead. When two headlines reduce to the same words and
carry the same number of figures, a disagreement in their figures refuses the
pair before either score can admit it; a figure missing from one headline does
not veto the pair.

For a join involving a multi-report cluster, every cross-pair that does not
match by headline must clear `guard_member_min` on its CSLS score. Strong
agreement on both the title centroids (`match_title_centroid_min`) and the
individual title pairs (`guard_title_pair_min`) can lower that Stage-1 minimum
to `relax_member_min`. Weak title agreement can veto a join below
`veto_full_ceiling`. In addition, the CSLS-shifted full centroid must clear
the merge floor and the median cross-pair score must clear
`match_member_median_min`; if any cross-pair matches by headline, the centroid
can instead clear the median threshold.

Candidate joins that pass Stage-1 without matching all cross-pairs by reduced
headline must clear three deterministic event-compatibility guards in order:

1. **Same-outlet margin (`policy.same_outlet_floor_delta`).** Joins whose
   combined members belong to one masthead must clear
   `floor_min + same_outlet_floor_delta` (and
   `match_member_median_min + same_outlet_floor_delta` on multi-member joins)
   and cannot use title relaxation, preventing recurring single-outlet beat
   columns from collapsing on house style.
2. **Asymmetric event-anchor compatibility (`extract-event-anchors.ts`, `compare-event-anchors.ts`).**
   Pinned Unicode 15.0 extraction reads proper actors, compact alphanumeric
   designations (`T-37` -> `t37`), institutional initialisms (excluding person
   role titles), bound place spans, headline sovereign polities, multilateral
   forum markers, unit- or currency-classed quantities, and explicit calendar
   dates from the headline and opening summary sentences. Multilateral forums
   (`G20`, `G7`, `COP`, `NATO`, `BRICS`), broad sovereign backdrop tokens, and
   single-token hubs appearing in more than `6%` (minimum `15`) of window URLs
   move to `broadAnchors` so shared backdrops alone never corroborate a join.
   Missing detail on either side is `unknown` and never vetoes. Below
   `policy.anchor_override_ceiling`, disjoint explicit calendar dates or
   disjoint quantities in the same unit or ISO currency class veto the join.
   Below `policy.uncorroborated_merge_ceiling` (checked against
   `min(raw_cosine, csls_score)`), joins are refused on headline bilateral
   counterpart clashes (for example `{china, uk}` vs `{china, france}`),
   multilateral plenary headlines paired against bilateral sidelines with fewer
   than two shared specific actors, disjoint specific anchor sets (`>= 2` per
   side), or single-actor hubs below `0.88` carrying two or more unshared
   specific entities on each side without a matching date, quantity or
   bilateral headline pair.
3. **Complete-link diameter bounds (`policy.min_all_pairs_cosine`, `policy.relax_all_pairs_cosine`, `policy.min_all_title_pairs_cosine`).**
   Every non-headline cross-pair in a multi-member join must clear both raw
   cosine bounds (`relax_all_pairs_cosine` when title agreement unlocks Stage-1
   relaxation, `min_all_pairs_cosine` otherwise) so a roundup or bridge report
   cannot chain incompatible endpoints.

The strongest permitted join goes first. After a join, the policy recomputes
the centers and checks proposed joins against every member again.

When `verification.mode` is `"shadow"` or `"enforce"`, `verify-ambiguous-joins.ts`
runs a bounded two-wave Stage-2 sequence-pair pass through
`/api/2026-12-11/verify-story-pairs` (`max_verified_pairs`,
`max_verify_ms`) over headlines and contiguous opening summary sentences (`<= 2`
sentences, `<= 750` characters). The committed default is `"off"`: both
Stage-2 waves are skipped and Stage-1 plus deterministic guards decide
membership. Wave 1 audits non-headline baseline joins below
`verification.auto_accept_ceiling` across both proposed clusters' anchors and
their lowest-cosine cross-member witness; Wave 2 checks guard-clean grey-zone
candidates in `[verification.candidate_floor, policy.floor_min)`. In `"shadow"`
mode, Stage-2 records `StoryEventDecision` outcomes and Stage-2 counters
without altering published membership. In `"enforce"` mode, joins judged
`different_event` stay apart while grey-zone candidates judged `same_event` on
all witnesses merge. If no verifier is configured or the first batch returns
`status: "unavailable"`, Stage-2 short-circuits immediately with zero further
batches and zero `merges_deferred_stage2` counts; `merges_deferred_stage2`
counts only active-verifier `"insufficient_evidence"`, `"budget_exhausted"`,
`"context_exceeded"` or `"invalid_output"` deferrals.

Assembly can cluster reports from one outlet if their URLs differ and they
clear the same-outlet margin and event-anchor checks. The
[nightly draw](how-the-content-similarity-judge-follows-its-thresholds.md#which-pairs-the-draw-can-take)
samples cross-outlet pairs plus same-outlet folds (`same_outlet_fold`)
containing a report from the reviewed day, stratified across `accepted_merge`,
`title_relaxed_merge`, `same_outlet_fold`, `anchor_vetoed` and
`near_floor_rejected`. It uses unadjusted `cosine * cosine_weight` scores and
reduced headlines, retaining anchor-vetoed cross-outlet pairs in the pool and
keeping the full-pool drift histogram over cross-outlet pairs so `pair-verdicts`
score invariants and drift baselines hold across slices. The Judge follows the
selected recipe's floor for sampling but never changes it.
`same_story_floor_applied` in the digest's manifest records what Assembly used;
an older day is not regrouped when the recipe changes.

## The window past midnight

The recipe's `window_hours` limits which earlier editions Assembly reads and
which dated reports the API can consider at the request's UTC cutoff. The API
skips reports without a usable summary or full vector. When
`allow_undated_same_day` is enabled in the recipe, reports placed on the
request's UTC day with `published_at: null` are admitted for same-day
clustering and fresh canonical-URL settlement; earlier-day placements without
`published_at` still skip with `MISSING_TIME`, and cross-day pairs still
require `published_at` within `window_hours` on both sides. Earlier reports
can join a cluster containing a report from this digest day; they are not
clustered independently or rewritten.

## What the reader sees

| Field | Meaning |
| --- | --- |
| `same_story_as` | The anchor of this day's cluster. A folded article keeps its own address, browse entry and search entry. |
| `also_covered_by` | Distinct other mastheads in this day's cluster, not feeds or earlier-day matches. Unassessed articles have no count. Zero is not evidence of exclusive coverage. |
| `covered_by` | Same-day outlet links derived when serving the page, not stored on the digest. Other outlets come first, with the strongest eligible link for each outlet. |
| `also_ran_earlier` | A bounded list of earlier mastheads with the date and address of a matching report. These links never fold a card across days. |

Today's anchor prefers a report eligible for a lead (`time_source: "feed"`,
non-truncated, high or medium band, readable headline), demotes commentary or
opinion feeds and prefixes (`policy.demoted_anchor_source_kinds`,
`policy.demoted_anchor_source_patterns`, `policy.demoted_anchor_title_prefixes`)
behind hard-news members, gates clusters of three or more today items on
intra-cluster centrality (`cos >= centroid_mean_cosine -
policy.anchor_centrality_floor_delta`) so peripheral spin-offs do not displace
core corroborated reports, applies `policy.anchor_opinion_penalty` to
`policy.demoted_anchor_article_kinds`, and breaks remaining ties by rank,
earlier run and item ID. Assembly gives the resulting membership and lead
signals to Top Stories. Top Stories selects leads without reclustering.

The page folds a card only when its anchor is available on the same route
and the reader did not link directly to the folded item. Outlet links use
the dated page and the item's fragment, so a folded or paged card remains
reachable. With `ui.draw_same_story` off, the page draws the original cards
without altering membership or search.

## What the Console measures

[Summaries](console.md#summaries-draws-the-grouping-that-was-published)
reads the accepted [cluster observation](../contracts/ledger-registry.md#cluster-observations)
for each digest revision and settles daily views to each UTC day's highest
`observation_revision` while offering per-run projection (`By run | By day`)
over `observed_at_utc`. Alongside published, assessed, folded and largest-group
counts, the `2026-12-13` observation persists scalar rollups for multi-outlet
vs single-outlet corroboration, repeated-summary groups, 36-hour earlier-edition
links, skip reasons, group-centre cosine extremes (mean, P10 min, weakest min),
intrinsic geometry (`silhouette_grouped`, `silhouette_all`,
`davies_bouldin_index`, `calinski_harabasz_index`, `dbcv_index`,
`hubness_skewness_k10`), Stage-1 triggers, deterministic guard vetoes, Stage-2
verification counts, 36-hour UUIDv5 churn, stage latencies and vector-cache
reuse. Historical `2026-12-07` rows read back with `null` on those rollup
columns rather than fake zeros, and both the Console merge-floor guide and the
nightly Judge's `draw` allocation read the single-sourced cluster recipe under
`config/cluster-stories/`.

## Design rationale

Rechecking weak links and raw pairwise diameters after each join keeps one
strong bridge from chaining distinct occurrences across a cluster. A separate
median check allows differences in framing without letting a few high scores
stand in for agreement across members. Neither a similar topic nor a raw
bi-encoder score proves that two reports describe the same event, and hiking
`policy.floor_min` leaves multi-outlet wire paraphrases ungrouped. Clone-deduplicated
CSLS local scaling lowers generic beat hubs without penalizing 10-plus-outlet
breaking stories, while asymmetric `unknown` handling on missing dates,
figures or short briefs preserves recall when a breaking alert joins a fuller
follow-up. On `embeddinggemma-2-onnx-fp32` over the 22-article forensic
benchmark, keeping `"task: sentence similarity | query: "` held
`hubness_skewness_k10` at `0.0692` and capped same-family different-event
cosines at `0.8762` (reaching `1.0000` guarded `b_cubed_f1` from `0.4810`
unguarded), whereas `"task: clustering | query: "` raised
`hubness_skewness_k10` to `0.8904` (`+0.8212`) and pushed distinct solar
tenders to `0.9340` cosine by grouping broad topics rather than single events.
Stage-2 previously vetoed some close joins and rescued others below the
Stage-1 floor. A small comparison against other scorers did not isolate whether
those benefits were necessary after the stricter event-anchor and diameter
guards in #2473, so verification is now opt-in. The pinned verifier,
shadow logging and enforce behavior remain available by selecting both
`verification.mode` and `verifier_preset_file`; normal preparation stages the
selected verifier. Restoring it can change borderline joins, so identical
clusters are not implied. A false join hides a different report behind an
anchor; a missed join leaves both cards visible.

## See also

- [../cluster-stories.md](../cluster-stories.md) - job ownership, identity and retry cost.
- [how-the-content-similarity-judge-follows-its-thresholds.md](how-the-content-similarity-judge-follows-its-thresholds.md) - the nightly draw and its evidence.
- [layout.md](layout.md) - the published payload and reader addresses.
