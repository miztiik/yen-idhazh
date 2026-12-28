# Topic tree: story clusters, events and topics in TypeScript

**Last Updated**: 2026-12-27
**Level**: 5 - persisted contracts, new service APIs, method and storage choices.

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | Story clusters, events and topics are rebuilt each run, do not nest, keep no IDs and carry no history. |
| Hard scope - in | One strict tree (topic > event > story cluster > story) with lasting IDs and recorded changes, updated after every digest run; events that taper in and out; merge and split detection; TypeScript storage APIs for vectors, graph and run-to-run state; the topic method in TypeScript; topic names; one metrics ledger and registry, with judge and code scores that settings are hill-climbed on, with no human step; 5W1H per event; a console view; a hot-topic pill on the home page. |
| ESCALATE triggers | T1: a published field or a frontend-copied contract changes outside rows 12 and 17. T2: a run's state download passes `warn_download_mb`. T3: a topic run would pass its workflow timeout. T4: HDBSCAN parity stays below the row 7 bar after matching definitions. T5: fetched text would reach anything but a fenced prompt data slot, or a new destination. T6: any new Python dependency or service. T7: a row needs our own code where this plan says buy (Guardrail #8 makes that a person's call). |
| Chosen strategy | Measure first, then build the tree on three reusable storage APIs: ledgers on `main` keep metrics and verdicts, release assets keep the working snapshot and change history, LanceDB serves search, SQLite holds the graph (Fowler, challenged by Andre). |
| Design basis | [The research design](unsupervised-topic-detection-event-clustering.md) ([section 4](#4-research-coverage-review-checklist) lists every departure) and six papers ([section 5](#5-paper-coverage)). Supersedes the "Deliver retrieval, graph reconciliation and correction APIs" row of the [story synthesis plan](20261112-multi-document-story-synthesis-plan.md), which builds the same graph in Python. |
| Execution | autonomous orchestrator per docs/how-to/execute-a-plan.md. Parallel N = 4. |

| What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- |
| Reader-facing topic pages | Readers see no tree | Tree checks and judged joins hold for two weeks of runs |
| Show, hide or drop uncertain copies on pages | Readers see copies as today | Topic pages exist |
| Reading paths, prominence and burstiness views | The console shows the tree, not a narrative | Topic pages exist |
| Metrics that decide nothing (2.11 lists them) | Nothing to act on | A decision needs one; raw facts allow adding it |
| GLiNER2 comparison | Entities come from spaCy only | A TypeScript GLiNER2 exists, or `fact_check` shows spaCy misses that matter |
| Approximate vector index | Exact search time grows with rows | Search time per run passes its budget |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Metrics registry, ledger and code measures on today's output | - | A | DONE | topic-row-1 | - | row-1 worker |
| 2 | Judge, frozen replay sets and quality scores | 1 | B | DONE | topic-row-2 | - | row-2 worker |
| 3 | Stop the story-cluster carry-over | - | A | DONE | topic-row-3 | - | row-3 worker |
| 4 | Publish state snapshots as release assets (persist-state) | - | B | DONE | topic-row-4 | - | row-4 worker |
| 5 | Vector store API (store-vectors) | - | B | DONE | topic-row-5 | - | row-5 worker |
| 6 | Graph store API (store-graph) | - | B | DONE | topic-row-6 | - | row-6 worker |
| 7 | Topic method in TypeScript, Python workers removed | 1 | B | DONE | topic-row-7 | - | row-7 worker |
| 8 | Strict tree with lasting IDs | 2, 3, 4, 5, 6, 7, 13 | C | DONE | topic-row-8 | - | row-8 worker |
| 9 | Event lifecycle, cold memory and activity | 8 | D | DONE | topic-row-9 | - | row-9 worker |
| 10 | Event joins by fitted scorer, typed edges | 2, 8, 13 | D | DONE | topic-row-10 | - | row-10 worker |
| 11 | 5W1H per event | 8, 13 | D | DONE | topic-row-11 | - | row-11 worker |
| 12 | Console topic page: quality, health and lineage | 9, 10, 11, 14 | F | DONE | topic-row-12 | - | row-12 worker |
| 13 | Story facts from the digest job | - | A | DONE | topic-row-13 | - | row-13 worker |
| 14 | Merge and split passes | 8 | E | DONE | topic-row-14 | - | row-14 worker |
| 15 | Topic names from noun phrases | 7 | C | DONE | topic-row-15 | - | row-15 worker |
| 16 | Place new stories after every digest run | 8, 9, 13 | E | DONE | topic-row-16 | - | row-16 worker |
| 17 | Hot-topic pill on the home page | 2, 15, 16 | F | DONE | topic-row-17 | - | row-17 worker |
| 18 | A second topic for an event that clearly fits two | 8, 12, 17 | G | DONE | topic-row-18 | - | row-18 worker |

## 2. Shapes (declared once; rows point here)

### 2.1 Identity

| Id | Level | Identity | Name |
| --- | --- | --- | --- |
| S1 | Story | The published `item_id` the topic job reads today, joined to story-cluster keys by the canonical key (SHA-256 of the source URL) | - |
| S2 | Story cluster | The story-cluster service's ID; a story it never placed gets UUIDv5(tree namespace, canonical key) | Central headline |
| S3 | Event | UUIDv5(tree namespace, `event` + founding story cluster ID + base_snapshot_id), allocated once and stored | Existing digest headline |
| S4 | Topic | UUIDv5(tree namespace, `topic` + founding event ID + base_snapshot_id), allocated once and stored | Existing topic label |

- The base snapshot in the name makes a retry from the same base mint the same IDs, and stops a later split reviving a merged ID.
- IDs pass on by the story-cluster heir rule: most shared members, then earliest member, then ID order.
- A merge keeps the heir and writes an alias from the other ID. A split keeps the ID on the heir part; other parts get new IDs.
- A name changes only when the named set keeps less than `cadence.label_reuse_overlap` of its members.
- UUIDv5 comes from `packages/ledger-file-writer/src/uuid/name-id.ts`.

### 2.2 Graph store (SQLite, `bun:sqlite`)

```text
node(id PK, kind, name, props JSON, state, created_at, last_report_at, retired_at, cold_month)
edge(id PK = UUIDv5(source, target, kind), kind, source_id -> node, target_id -> node,
     weight, weight_kind cosine|join_probability|relation, weight_version, evidence JSON, created_at, retired_at)
alias(old_id PK, new_id -> node, created_at)
change(change_id PK, op, level, subject_id, from_ids, to_ids, weight, evidence JSON, reason, rule_version, decided_at)
proposal(id PK, kind merge|split, node_ids, first_seen_at, agreeing_runs)
```

| Id | Edge kind | Meaning |
| --- | --- | --- |
| K1 | `member_of` | story -> story cluster -> event -> topic |
| K2 | `follows` | story cluster -> an earlier story cluster, in the same or another event, only where event times (row 13 facts) or an explicit reference support the order |
| K3 | `related` | two story clusters with a supported link and unknown direction; never on a reading path |

- `member_of` weight is the join score at its level (story cluster to event: cosine until row 10, join probability after; event to topic: centroid cosine). `follows` and `related` weight is a separate relation score: the rarity-weighted shared-entity overlap, written only when the two share an entity and their meaning cosine is at least `relation_floor`, to at most `edge_fanout` story clusters. A same-event score is not relation strength, so nothing is linked just to fill the fan-out. Every weight names its kind and version, and views compare only like with like. Evidence keeps both cosines, shared names and the time gap; a view fades the weight by activity and stores nothing faded.
- These edges are the story-cluster graph: stored once, never recomputed per view. Story nodes keep their observed time while their event is hot.
- The store enforces: endpoints exist; source differs from target; a parent is the next level up; one active `member_of` per source (partial unique index). At checkpoint every story and story cluster has exactly one parent and `follows` has no cycle. An event may have no topic (shown as unclassified). Allowed parent kinds come from `config/store-graph.json`.
- A dormant event leaves a stub (name, topic, last_report_at, cold_month) so active edges stay valid; stubs go when their signature does (`signature_months`).
- `change` holds the last `change_retention_days`; older rows move to one file per month in the snapshot, kept `change_months`.

### 2.3 Vector store (LanceDB)

| Id | Table | Columns |
| --- | --- | --- |
| V1 | `stories-<ISO week>` (one per week, kept `story_weeks`) | story_id, revision (SHA-256 of the encoder recipe and the embedded text), text (headline + summary), meaning float32[768], facts (the row 13 contract, JSON), observed_at |
| V2 | `events` (hot events) | event_id, topic float32[768] (running mean), founder float32[768], recent (newest `recent_members` contributions, float32[768] each), sum float32[768] and count over contributions, signature text |
| V3 | `clusters` (story clusters of hot events with 2+ story clusters; a one-cluster event's founder stands for it) | story_cluster_id, event_id, meaning float32[768] (mean of contributions), first_seen_at |
| V4 | `anchors` (cold, one table per month) | event_id, founder and recent-centroid meaning float32[768], retired_at |
| V5 | `signatures` (dormant events) | event_id, cold_month, founder_story_id, founder_day (published UTC day), text (entities and top terms), full-text index |

- `meaning` uses `encoder.event_prefix`, `topic` uses `encoder.topic_prefix`; the prefixes differ, so the columns do.
- The encoder recipe is the preset, both prefixes, dimensions and precision. A run whose recipe differs from the manifest re-embeds the window instead of mixing.
- Full-text index on `text`; exact vector search; no ANN index below `ann_index_above_rows`.
- A new revision for an existing story_id is refused unless the request names the revision it replaces.
- Retention is by dropping a week, never by deleting rows, so only the current week changes and is uploaded. A search reads each kept week, merges each channel (vector distance, text score) by score across weeks, then fuses the two channels by rank, so a weak match in one week never outranks a strong one in another.
- Events keep their own newest vectors, so joining never depends on a week that has been dropped. The sum and count give both the cosine to the centroid and the average cosine to members; the first inflates for large spread events.
- Size at 1,000 stories a day (estimate): five weeks of stories about 165 MB, hot events about 75 MB. 10,000 stories with two float32 vectors took 59 MB in a test, so one vector per story is about 3.6 KB with text.

### 2.4 Snapshot as release assets (prerelease `topic-state`)

```text
manifest-<snapshot_id>.json          commit point, uploaded last
graph-<sha>.sqlite                   changes-<YYYY-MM>-<sha>.jsonl.gz
stories-<ISO week>-<sha>.tar         events-<sha>.tar         clusters-<sha>.tar
signatures-<sha>.tar                 cold-<YYYY-MM>-<sha>.tar  replay-<sha>.tar
```

`manifest`: schema_version, snapshot_id, base_snapshot_id, created_at, lifecycle settings, encoder (preset, prefixes, dimensions, precision), story_days (covered, missing), consumed_facts (artifact IDs still within their retention), integrity (`valid` or `invalid`), input_coverage (`complete` or `partial`), unresolved_count, assets (name, kind, sha256, bytes). Instants are UTC.

A publish uploads changed assets under content-hash names, then the manifest: that upload is the only commit point. It then deletes assets that neither of the newest two manifests names. Only a `valid` snapshot is published. Loading returns the newest manifest seen (the head) and the manifest actually used (the base): a broken head loads the previous one and records partial coverage, and publishing refuses when the head has moved. A missing release fails the run unless a named workflow input asks for an empty start. Topic runs share one concurrency group; a refused publish retries once from the new head. A run downloads only the assets it needs; git history never holds the state. The repository is already 0.8 GB (GitHub asks for under 1 GB), so `main` gets only small capped files.

### 2.5 Ledgers on `main` (each registered with compaction before its first writer)

| Id | Ledger (writer) | Columns beyond version, date, run_id |
| --- | --- | --- |
| L1 | `topic-metrics` (topic runs and judge settle) | metric_id, metric_version, level, population (`live`, `tune`, `holdout`), numerator, denominator, interval_low, interval_high, setting_digest, judge_fingerprint; key run_id + metric_id + population + setting_digest + judge_fingerprint, first wins |
| L2 | `topic-tree-cases` (record step) | case_id, task, subject_ids, features (logged when the join was decided), day_gap, sampling_probability, planted_expected, window (`live`, `tune`, `holdout`) |
| L3 | `topic-tree-verdicts` (judge) | case_id, judge_model, prompt_digest, answer, answer_swapped, readings_agree, decode_seconds |
| L4 | `tree-setting-trials` (record step) | trial_id, level, setting, setting_digest, gain, gain_low, gain_high, status (tried, active, held, rolled_back), reason; its scores are L1 rows |

Two contracts are not ledgers, so per-story volume stays off `main`:

- `tree-change` (change_id from base snapshot, op, subject and targets; op create, join, follow, relate, retract, merge, split, reassign, rename, dormant, recover; level, subject_id, from_ids, to_ids, weight, evidence, reason, rule_version, decided_at): lives in the snapshot and publishes with the state it describes.
- `story-facts` (story_key, entities (text, label), who, did, whom, where, when_from, when_to, when_precision, negated, planned, evidence_sentence, text_fingerprint, fingerprint_complete): a digest run artifact that the next topic run folds into the snapshot.

Judge tasks: `same_occurrence` (two stories), `event_join` (a story and a candidate event, the question the join scorer answers), `odd_story`, `odd_event`, `duplicate_topic`, `block_grouping`, `relation` (two linked story clusters); row 15 adds `name_coverage`, row 11 `fact_check` and row 17 `pill_check` (does a pilled story belong to its hot topic or event). The `topic-quality` ledger stops being written; its history stays readable.

### 2.6 APIs (dated prefix set by the declaring row; each service also serves health and schema)

Requests and responses are declared in each service's contract file before its logic.

| Id | Operation | Request -> response |
| --- | --- | --- |
| A1 | `persist-state`: load-state-snapshot | cold months wanted -> directory, manifest (base), head, used_previous |
| A2 | `persist-state`: publish-state-snapshot | directory, head -> manifest, or refused when the head moved |
| A3 | `store-vectors`: open-vector-store | directory, recipe -> tables |
| A4 | `store-vectors`: upsert-vector-rows | table, rows, replaced revisions -> written, refused |
| A5 | `store-vectors`: search-vector-rows | table, column, vector and or text, filter, limit -> hits (id, rank, scores); `signatures` is text-only |
| A6 | `store-vectors`: read-, delete-, retire-vector-rows | table, ids (retire: month, anchors) -> rows or counts |
| A7 | `store-vectors`: checkpoint-vector-store | - -> files |
| A8 | `store-graph`: open-graph-store | directory -> counts |
| A9 | `store-graph`: upsert-graph-nodes, upsert-graph-edges | nodes or edges -> written, refused |
| A10 | `store-graph`: write-graph-aliases, resolve-graph-ids | aliases or ids -> current ids |
| A11 | `store-graph`: read-graph-nodes, read-graph-neighbourhood | ids or kind and limit; id, edge kinds, depth -> nodes, edges |
| A12 | `store-graph`: record-graph-changes, read-graph-changes, write-graph-proposals | changes, a retention window or proposals -> changes |
| A13 | `store-graph`: retire-graph-records | ids, month -> counts |
| A14 | `store-graph`: checkpoint-graph-store | change_retention_days, change_months -> integrity, file |
| A15 | `track-topics` (exists) | adds link-story-events, assign-event-topics, measure-topic-tree (2.10 scores for the current tree or a replayed setting), split out of build-topic-map; revise-event-tree, revise-topic-tree (row 14); suggest-topic-names (row 15); explain-event (row 11); place-new-stories (row 16); rank-hot-topics (row 17) |

### 2.7 Join and evolve rules

| Id | Membership | Join | Evolve and devolve |
| --- | --- | --- | --- |
| R1 | Story -> story cluster | The story-cluster service, unchanged: every member must agree, except that identical headlines merge directly | merge, split, expire in the service; a service merge keeps the heir's event; a single story the service places later merges into that ID |
| R2 | Story cluster -> event | Hybrid search over the kept weeks of stories, this run's new ones and the hot events' own vectors (so a quiet event older than `story_weeks` is still found); must reach `founder_floor` against the founder, so late developments still join, and pass the join rule against most of the newest `recent_members`; the best passing event wins; otherwise a new event. Dormant events are reached through `signatures` (2.9) | follow, split and merge (row 14), dormant, recover. Other passing events get `related` edges |
| R3 | Event -> topic | HDBSCAN over one vector per event; weekly full fit; after every digest run, new events are placed by the existing saved-centroid rule; unplaced events are clustered again nightly | new, fade, split and merge (rows 8 and 14); shown after `show_topic_after_runs` runs |

- The founder vector is the founding story's `meaning` vector and never moves. A centroid is the normalized mean of contributions only: stories with the same text or a matching full-text fingerprint count once. An event's topic vector is that mean over its `topic` vectors.
- The join rule until row 10 compares centroids: `events.link_similarity`, or `events.anchored_similarity` with `events.anchored_shared` shared entities (row 13 facts; the existing event-anchor extractor for stories without them). The research's founder/centroid blend is a hill-climb trial, not the default.

### 2.8 Config

| Id | File | Keys and defaults |
| --- | --- | --- |
| C1 | `config/track-topics.json` `tree` | tau_median_multiple 3; tau_min_days 1; tau_max_days 30; active_enter 1.5; active_exit 0.5; dormant_below 0.05; dormant_after_days 15; anchor_months 12; signature_months 24; signature_min_contributions 2; change_months 24; recent_members 5; retrieval_candidates 15; founder_floor 0.75 (estimate; row 10 fits it); fingerprint_match_floor 0.9 (estimate); merge_split_agreeing_runs 2; edge_fanout 3; relation_floor 0.7 (estimate); join_trial_step 0.02; view_days 30; view_top_topics 30; view_events_per_topic 10; view_cluster_days 3; change_retention_days 7; show_topic_after_runs 3; copy_candidate_cosine 0.94 (research value, reported only); scorer_enforced true (off switch; no active scorer means the fixed rule) |
| C2 | `config/store-vectors.json` | tables, vector precision float32, story_weeks 5, ann_index_above_rows |
| C3 | `config/store-graph.json` | allowed parent kinds, parent-required kinds, acyclic kinds |
| C4 | `config/persist-state.json` | release tag `topic-state`, snapshots_kept 2, warn_download_mb 500 |
| C5 | `config/topic-join-scorer.json` | features, min_cases, min_holdout_joins 400, precision_floor 0.90, max_cut_step; fitted versions live in L4 |
| C6 | `config/topic-metrics.json` | the metric registry (2.11) |
| C7 | `config/track-topics.json` `hot` | activity_ratio 1.5; exit_ratio 1.2; baseline_days 14; min_outlets 5; outlet_hours 48; event_outlets 8; event_hours 24; max_topics 3; max_home_share 0.1; min_placement_precision 0.9; clean_days 14; pill_days 3; stale_after_hours 12 (all estimates) |

### 2.9 Activity, lifecycle and memory

activity = sum over contributions of exp(-age / tau). tau = `tau_median_multiple` x the event's median report gap, leaning on the corpus median when the event has few gaps, clamped to `tau_min_days`..`tau_max_days`. Age counts from the story-cluster ledger's first acceptance time.

| Id | State | Rule |
| --- | --- | --- |
| Y1 | emerging | activity has not yet reached `active_enter` |
| Y2 | active | activity reaches `active_enter`; stays until below `active_exit` |
| Y3 | fading | below `active_exit` after being active |
| Y4 | dormant | activity below `dormant_below` and silent longer than the larger of `dormant_after_days` and 3 tau: leaves the hot store |

| Id | Memory tier | Holds | Read |
| --- | --- | --- | --- |
| M1 | hot | graph, the `events` and `clusters` tables and `story_weeks` of stories | every run |
| M2 | signature | entities, top terms and founder story of each dormant event with `signature_min_contributions` or more contributions, for `signature_months` (about 23 MB a year at 1,000 stories a day, estimate; indexing every event would cost about eight times as much) | every run |
| M3 | cold | founder and recent-centroid vectors of the M2 events, by month; months older than `anchor_months` leave the next publish | only months a signature match names |
| M4 | history | every `tree-change`, one file per month for `change_months` | rebuild |

A signature match older than `anchor_months` is verified by embedding its founder story again, read from the published day the signature names. There is no hand-set age penalty: silence, log(1 + silence / tau), is a scorer feature learned from judged cases (row 10), and hot and recovered events use one join rule. A dormant event with too few contributions for a signature keeps only its history, so a later follow-up starts a new event. A topic's activity is the sum of its events'.

### 2.10 Quality and hill climbing

| Id | Level | Climb (the one number a trial must improve) | Vetoes (must not worsen) |
| --- | --- | --- | --- |
| Q1 | Story cluster | B-Cubed F0.5 on judged blocks (precision counts double) | recall; mate precision; largest cluster |
| Q2 | Event | wrong joins on judged different-event pairs (lower is better) | missed joins above what fixed reference floors miss on the same cases plus `judged.missed_join_ceiling.max_rise` (0.05), so adoptions never ratchet it; CEAF-e; predicted to reference count ratio; weakest consecutive link |
| Q3 | Topic | intruder accuracy: 5 member headlines plus 1 from the nearest topic (chance 1 in 6), 3 draws | unplaced share inside 15-30%; topic count band; duplicate topics; ID retention; name coverage; placement precision |
| Q4 | Tree | - | rule violations 0 (a gate) |

- One climb number per level, never a composite: with two, every change wins something. Precision and recall are shown beside it.
- Only items with a candidate neighbour are scored, because single-report items (88% of story clusters today) would inflate every level.
- Candidate settings are the HDBSCAN sweep, join thresholds stepped by `join_trial_step`, the founder/centroid blend and each new scorer version. A trial replays the `tune` window with its new joins judged first; a topic trial needs its own intruder verdicts, so at most one runs a night.
- A setting is kept only when the bootstrap interval of its gain excludes zero (paired for story clusters and events, unpaired for topics, whose judged items differ per setting), no veto worsens, and it does not worsen on the `holdout` window that no trial replays. An event setting or join scorer also needs `judged.min_different_event_cases` (10) judged joins to another event: a gain measured on fewer looks sure when it is not. Every trial is filed in L4; the next run uses the newest active setting, with no human step.

### 2.11 Metrics

The registry (`config/topic-metrics.json`) declares each metric once: id, level, name, meaning, unit, direction (higher, lower, band), target, role (climb, veto, watch), the decision it informs, cost (code or judged), nightly sample (judged only) and version. A metric that informs no decision is not collected. L1 stores numerator and denominator, so nights combine; the console renders from the registry, so a new metric needs no console code. Climb and veto metrics are 2.10; the watch metrics:

| Id | Level | Watch metrics | Informs |
| --- | --- | --- | --- |
| W1 | Story cluster | precision and recall; wrong and missed joins; mate precision (judged pairs drawn from inside clusters, per pair, so large ones weigh more); size p95 and max; singleton share; span hours p95; copy share; ID retention | the join floor |
| W2 | Event | precision, recall and F1; wrong and missed joins by day gap; retrieval candidate recall; joins refused only by the founder floor; spread p95; span days, places and days per event; states; revivals within 30 days; recoveries, missed and false; merges, splits, their judged precision and merge-then-split reversals; ID retention; judged edge precision; largest event | floors, retrieval, tau, lifecycle, merge rules, edges |
| W3 | Topic | DBCV; membership churn; name churn; largest topic share | fit cadence, rename rule |
| W4 | Judge | planted cases caught; same answer in both orders; unresolved share; agreement with the audit model and the committed labels; minutes | whether tonight's verdicts count |
| W5 | Store | vectors added and retired; snapshot, largest asset and download MB; search ms | retention, T2 |
| W6 | Hot pill | share of home stories pilled; judged precision of pilled stories | whether the pill shows (2.12) |

Not collected: outlets per cluster (a property), minimum cosine to centroid (mate precision covers it), mean link (the weakest decides), C_v, keyword diversity, silhouette, name faithfulness (never fired), publisher entropy; ARI, AMI and V-measure (the B-Cubed and CEAF-e question again); TDT cost (needs invented costs); graph growth. Merge and veto counts that `story-clusters` already records are read, not recounted.

### 2.12 Hot topics

- A topic is hot when its activity is `activity_ratio` x its own `baseline_days` median and `min_outlets` independent outlets (copies counted once) reported within `outlet_hours`; it stays hot until below `exit_ratio`; at most `max_topics`. An event with `event_outlets` outlets within `event_hours` is hot by itself, so a breaking story does not wait to become a topic.
- A story is pilled when it is in a hot event or confidently placed in a hot topic, at most `max_home_share` of home stories, most active first.
- The pill turns itself on only after `clean_days` with no broken tree rule and judged precision of pilled stories at least `min_placement_precision`; until then it is computed and measured but not shown.

## 3. Rows

### Row #1 - Metrics registry, ledger and code measures on today's output

- **Scope:** One metrics ledger and registry, filled by every run with the code-only measures, taking over what the topic-quality ledger records.
- **Files touched:**
  - config/topic-metrics.json (new)
  - packages/common-contracts/src/schemas/config-files/topic-metrics.schema.ts (new)
  - packages/common-contracts/src/schemas/topic-metrics-row.schema.ts (new)
  - packages/common-contracts/src/schemas/envelope.schema.ts
  - packages/common-contracts/src/index.ts
  - packages/common-contracts/test/ledger-row-cases.ts
  - packages/ledger-file-writer/src/declare-ledger-settlement.ts
  - config/ledgers.json
  - config/gardener/compact-topic-metrics.json (new)
  - config/gardener/config/idhazh_gardener.json
  - backend/idhazh/contracts/ledger_name.py
  - backend/tests/contracts/test_native_typescript_bindings.py
  - services/track-topics/src/measure-tree-shape.ts (new)
  - services/track-topics/src/read-story-clusters.ts (new)
  - services/track-topics/src/build-metric-rows.ts (new)
  - services/track-topics/src/measure-run-quality.ts
  - services/track-topics/src/record-topic-telemetry.ts
  - services/track-topics/src/build-topic-quality-row.ts (delete)
  - services/track-topics/src/file-quality-row.ts
  - services/track-topics/src/hold-quality-row.ts
  - services/track-topics/src/report/name-quality-measures.ts
  - services/track-topics/src/report/read-quality-facts.ts
  - services/track-topics/src/report/render-health-tab.ts
  - services/track-topics/src/report/render-linking-section.ts
  - services/track-topics/test/topic-quality.test.ts
  - .github/workflows/track-topics.yml
  - docs/architecture/track-topics.md
- **Acceptance gates:** Local: type checks, the track-topics test and the contract binding tests. CI: full suite.
- **Oracle:** An in-memory map with one event split across two topics and one three-day event yields exactly those counts; a value for an unregistered metric is refused; every measure the old row carried has a registry id or is in the "not collected" list. It cannot settle whether a grouping is right.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | One long ledger, so a new metric is a registry entry, not a schema change; the old topic-quality rows stay readable and no more are written | Fowler, Andre |
| 2 | Code measures: events in 2+ topics or partly unplaced; span days; reports per event; singletons; story-cluster size from the `story-clusters` ledger (read by named days); weakest consecutive link per event; share of IDs kept from the previous run | Andre, research E7-E10, survey coherence |
| 3 | Baseline to beat: 42 of 647 multi-cluster events span 2+ topics, events reach 14 days, one story-cluster ledger cluster holds 136 stories | Measured 2026-12-26 |
| 4 | The Python ledger-name list gains a name because Python still validates the ledger registry | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Add columns to topic-quality | Every metric becomes a contract change | Fewer files now; a migration per metric later | Fowler |
| 2 | Largest-cluster share alone (research limit 4%) | The 136-story chain is 1.6% of stories and passes it | Nothing; it stays a watch metric | Andre |

### Row #2 - Judge, frozen replay sets and quality scores

- **Scope:** The topic job samples cases, the existing content-similarity judge answers them on its nightly run, and the frozen answers score any setting by replaying it.
- **Files touched:**
  - services/track-topics/src/draw-tree-cases.ts (new)
  - services/track-topics/src/freeze-replay-set.ts (new)
  - services/track-topics/src/replay-tree-setting.ts (new)
  - services/track-topics/src/score-reference-groups.ts (new)
  - services/track-topics/src/link-story-events.ts
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/src/record-topic-telemetry.ts
  - services/track-topics/src/build-metric-rows.ts
  - packages/common-contracts/src/schemas/tree-setting-trials-row.schema.ts (new)
  - config/gardener/compact-tree-setting-trials.json (new)
  - packages/common-contracts/src/schemas/topic-tree-cases-row.schema.ts (new)
  - packages/common-contracts/src/schemas/topic-tree-verdicts-row.schema.ts (new)
  - packages/common-contracts/src/schemas/envelope.schema.ts
  - packages/common-contracts/src/index.ts
  - config/topic-metrics.json
  - packages/ledger-file-writer/src/declare-ledger-settlement.ts
  - config/ledgers.json
  - config/gardener/compact-topic-tree-cases.json (new)
  - config/gardener/compact-topic-tree-verdicts.json (new)
  - config/gardener/config/idhazh_gardener.json
  - backend/idhazh/contracts/ledger_name.py
  - backend/tests/contracts/test_native_typescript_bindings.py
  - services/content-similarity-judge/src/judge-tree-cases.ts (new)
  - services/content-similarity-judge/src/create-similarity-judge-app.ts
  - services/content-similarity-judge/src/api-paths.ts
  - services/content-similarity-judge/src/prepare-similarity.ts
  - services/content-similarity-judge/src/settle-similarity.ts
  - services/content-similarity-judge/test/judge-tree-cases.test.ts (new)
  - tools/council-caller/src/request-similarity-worker.ts
  - config/judges/content-similarity-judge.json
  - config/judges/content-similarity-canaries.json
  - config/prompts/judge-topic-tree/ (one file per task, new)
  - docs/architecture/publishing/llm-council.md
  - docs/architecture/track-topics.md
- **Acceptance gates:** Local: type checks and focused tests with recorded model replies. CI: full suite, then one council dry run on a branch before merge.
- **Oracle:** Recorded replies produce verdict rows in both orders and reference groups; one missed planted case voids the night's tree verdicts; a replayed setting that only renames IDs scores the same. It cannot settle whether the judge is right, or find missed joins that neither search reaches.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | `event_join` asks whether a story belongs to a candidate event, shown its founder and newest stories; the linker records each decision's candidates, pre-join members and features, so the scorer learns the question it answers (today's linker keeps only the result) | Andre |
| 2 | Sample by day gap (0-1, 2-4, 5-14, 15+) from joins, near misses and rejections, plus cases that only share rare names, drawn without vector search; `same_occurrence` pairs are also drawn from inside multi-story clusters in proportion to their pairs, so a long chain is sampled often; record each sampling probability | Andre, research E6, E23 |
| 3 | Questions never show scores or the current grouping | Research: judge stays blind |
| 4 | `block_grouping`: the judge groups up to 6 related stories, twice in shuffled order; agreement is a reference grouping for B-Cubed and CEAF-e, disagreement is counted as unresolved. The same task is the one review of contradictory pairs | Research: one review of contradictory judgments |
| 5 | Two windows freeze with their stories and days: `tune` for trials, `holdout` only for the accept check; at 130 s a case, 400 held-out joins cost about 14 judge-hours, spread over nights (estimate) | Andre |
| 6 | Scores per level follow 2.10, with bootstrap intervals | Andre, B-Cubed and CEAF-e from arXiv 2101.11059 |
| 7 | Model by test: the current Qwen 3.8 9B (median 130 s a case, 81% same answer in both orders), Gemma 4 12B QAT and Gemma 4 E4B on the same cases; take the cheapest that catches every planted case, agrees with itself at least as often as today and agrees with the committed model-labelled pairs at least as well | Andre |
| 8 | A judge that tunes a setting never audits it; a second model family audits a separate sample | Andre |
| 9 | Planted cases: syndicated copy (same), stories from distant topics (different), same template on different dates (different); a consumer drops a run's verdicts when any planted case failed | Andre |
| 10 | Identical-headline merges are sampled too, since they skip the member check | Fowler |
| 11 | The judge reads each case's text from the published days by story key | Fowler, CLAUDE.md G11 |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A new judge tenant | The research extends the existing judge; a tenant duplicates shard, settle and report code | A new service, council registration and workflow wiring | Research |
| 2 | Judge every join live | 130 s a case and unstable | About a day of runner time per day of stories (estimate) | Andre |
| 3 | Train the scorer on story pairs | A join is a story entering an event; pair verdicts cannot teach the runner-up margin or the silence features | Fewer case types | Andre |

### Row #3 - Stop the story-cluster carry-over

- **Scope:** A story cluster's members outside the current window stay only with that cluster's own heir, and only while accepted within `inactivity_hours`.
- **Files touched:**
  - services/cluster-stories/src/resolve-cluster-ids.ts
  - services/cluster-stories/test/cluster-identity.test.ts
  - docs/architecture/cluster-stories.md
- **Acceptance gates:** Local: cluster-stories type check and identity test. CI: full suite.
- **Oracle:** In memory, a 36-member cluster with one member grouped elsewhere gives that group only that member; a member carried for three days is gone after one run; the existing heir test now expects the absorbed cluster's out-of-window member not to move. It cannot settle whether this run's grouping is right.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Lifecycle rows and the ledger shape do not change; rows already written keep what the active slice drops | Fowler |
| 2 | An absorbed cluster's out-of-window members leave the active slice | Fowler |
| 3 | Chains already stored drain on the first run, because carried members older than `inactivity_hours` drop | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Move members only when a majority moved | One rule more, and a slow chain still passes | A new config key and test | Fowler |
| 2 | Reset the active slice once | Breaks continuity for live clusters | A dated switch to remove later | Fowler |

### Row #4 - Publish state snapshots as release assets (persist-state)

- **Scope:** One API loads and publishes a manifest-checked snapshot as assets of a `topic-state` prerelease.
- **Files touched:**
  - services/persist-state/ (new: package.json, bun.lock, tsconfig.json, src/serve-state-api.ts, src/create-state-app.ts, src/declare-state-contracts.ts, src/load-state-snapshot.ts, src/publish-state-snapshot.ts, src/call-release-assets.ts, src/verify-snapshot-manifest.ts, test/persist-state.test.ts)
  - config/persist-state.json (new)
  - frontend/scripts/test-scope.ts
  - .github/workflows/ci.yml
  - docs/reference/persist-state-api.md (new)
  - docs/reference/api-routing.md
- **Acceptance gates:** Local and CI: type check and the service test against an in-memory release, then the full suite. Before merge, one dispatched run publishes to and loads from a throwaway release, as a live check outside the test suite.
- **Oracle:** Publish then load returns identical bytes; a publish stopped before the manifest leaves the previous snapshot current; a publish over a moved head is refused; a corrupt head loads the previous snapshot and the next publish succeeds; a wrong sha256 loads the previous snapshot; unchanged assets are not uploaded again; assets no kept manifest names are deleted. It cannot settle GitHub availability.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Release assets: each under 2 GB, up to 1,000 per release, no limit on total size or bandwidth; `@octokit/rest` for the calls | GitHub releases documentation, Fowler |
| 2 | Content-hash names, manifest uploaded last, newest two snapshots kept | Research: retain the previous valid snapshot |
| 3 | Every asset is checked against its manifest sha256 before use | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A single-commit orphan branch | Every run pushes new binary files that force-pushes leave on GitHub until it cleans up, so the repository grows; needs the CLAUDE.md section 7 force-push permission | About 100 MB of new objects a run (estimate) | Fowler |
| 2 | Actions cache | Evictable; research forbids starting empty on a miss | A rebuild path that re-embeds the window | Fowler |

### Row #5 - Vector store API (store-vectors)

- **Scope:** A job-local LanceDB service for hybrid search, upsert, retirement and checkpoint, reusable by any caller.
- **Files touched:**
  - services/store-vectors/ (new: package.json, bun.lock, tsconfig.json, src/serve-vector-api.ts, src/create-vector-app.ts, src/declare-vector-contracts.ts, src/open-vector-store.ts, src/upsert-vector-rows.ts, src/search-vector-rows.ts, src/read-vector-rows.ts, src/delete-vector-rows.ts, src/retire-vector-rows.ts, src/checkpoint-vector-store.ts, test/store-vectors.test.ts)
  - config/store-vectors.json (new)
  - frontend/scripts/test-scope.ts
  - .github/workflows/ci.yml
  - docs/reference/store-vectors-api.md (new)
  - docs/reference/api-routing.md
- **Acceptance gates:** Local: type check and the service test on a temporary store. CI: full suite on Linux, which proves the native package there.
- **Oracle:** A new revision without its predecessor is refused; the same text under another encoder recipe gets another revision; hybrid search returns a keyword-only and a meaning-only match; a signature is found by its entities; an unindexed new row is found; across two weeks a weak match never outranks a strong one; dropping a week removes only its rows; retire moves rows into the named month. It cannot settle recall on real news (row 2 measures it).

| # | Decision | Authority |
| --- | --- | --- |
| 1 | `@lancedb/lancedb` with its RRF reranker | Fowler; hybrid search verified under Bun |
| 2 | float32 vectors; one story file per ISO week holding its live rows as Arrow IPC, so no old version leaves the job and no compaction is needed; in the job the kept weeks are one table, so BM25 weighs them alike | Fowler, CLAUDE.md G12 |
| 3 | Table schemas are declared in config and checked on every write | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | `sqlite-vec` plus SQLite full-text in the graph file | Gives up LanceDB's tested hybrid search and the research layout | Loading a native SQLite extension under Bun and our own rank fusion | Fowler |
| 2 | float16 vectors | Full precision is kept | About half the bytes; a config change | Fowler |
| 3 | One story table with rows deleted as they age | Deletes rewrite files, so every run uploads the whole table | No partition code | Fowler |

### Row #6 - Graph store API (store-graph)

- **Scope:** A job-local SQLite service holding typed nodes, edges and aliases, with the tree rules enforced by the database.
- **Files touched:**
  - services/store-graph/ (new: package.json, bun.lock, tsconfig.json, src/serve-graph-api.ts, src/create-graph-app.ts, src/declare-graph-contracts.ts, src/create-graph-schema.ts, src/open-graph-store.ts, src/upsert-graph-records.ts, src/write-graph-aliases.ts, src/read-graph-records.ts, src/record-graph-changes.ts, src/write-graph-proposals.ts, src/retire-graph-records.ts, src/checkpoint-graph-store.ts, test/store-graph.test.ts)
  - config/store-graph.json (new)
  - frontend/scripts/test-scope.ts
  - .github/workflows/ci.yml
  - docs/reference/store-graph-api.md (new)
  - docs/reference/api-routing.md
- **Acceptance gates:** Local: type check and the service test on a temporary file. CI: full suite.
- **Oracle:** A second active parent, or a story placed under a topic, is refused; a story with no story cluster fails checkpoint; a `follows` cycle fails checkpoint; a dangling edge is refused; a merge alias resolves; a checkpointed file reopens to identical rows. It cannot settle whether a grouping is right.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | `bun:sqlite` (built into Bun, no new dependency), strict tables, recursive queries for neighbourhoods; checkpoint writes one file with `VACUUM INTO` | Fowler |
| 2 | Callers speak the API, never SQL, so the engine can change behind it | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | `@nicia-ai/typegraph` | Pre-1.0 (0.76, first released 2026-02); its built-in SQLite setup needs `better-sqlite3`, so Bun needs the Drizzle driver (tested, one-parent rule works); stores properties as JSON in its own tables | Two dependencies and release churn; buys typed traversals and bitemporal reads we do not need yet. Revisit if "as of" graph queries are needed | Fowler |
| 2 | `graphology` | An in-memory graph library, not a store | Only worth adding for graph algorithms; none are used for membership | Fowler |
| 3 | Graph tables in LanceDB | No transaction across tables (the research notes this), no unique or foreign keys | Our own integrity checks and manifest-level atomicity | Research, Fowler |
| 4 | An embedded graph database | The main one, Kuzu, was archived in 2025-10; its forks are young | A young dependency and a second query language | Fowler |

### Row #7 - Topic method in TypeScript, Python workers removed

- **Scope:** The current BERTopic method runs in TypeScript with the same inputs and settings, and the topic job no longer installs Python.
- **Files touched:**
  - services/track-topics/src/reduce-story-vectors.ts (new)
  - services/track-topics/src/cluster-story-vectors.ts (new)
  - services/track-topics/src/weigh-class-terms.ts (new)
  - services/track-topics/src/pick-topic-keywords.ts (new)
  - services/track-topics/src/score-coherence.ts (new)
  - services/track-topics/src/score-cluster-density.ts (new)
  - services/track-topics/src/fit-story-topics.ts
  - services/track-topics/src/form-story-topics.ts
  - services/track-topics/src/mount-topic-labels.ts
  - services/track-topics/src/score-topic-map.ts
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/src/run-topic-worker.ts (delete)
  - services/track-topics/worker/fit_topics.py (delete)
  - services/track-topics/worker/mount_labels.py (delete)
  - services/track-topics/worker/score_fit.py (delete)
  - services/track-topics/worker/requirements.txt (delete)
  - services/track-topics/package.json
  - services/track-topics/bun.lock
  - services/track-topics/test/fit-story-topics.test.ts
  - .github/workflows/track-topics.yml
  - .github/workflows/ci.yml
  - frontend/scripts/test-scope.ts
  - docs/architecture/track-topics.md
  - docs/architecture/what-still-runs-in-python.md
  - docs/reference/track-topics-api.md
- **Acceptance gates:** Before deleting the workers, one CI run compares both on identical inputs: HDBSCAN labels and membership probabilities from the same 5-D points (adjusted Rand >= 0.99), representative documents, keywords (class TF-IDF, then KeyBERT-inspired and MMR with the existing text encoder), the all-noise and tie cases, time and memory on a full window, and row 1 measures, silhouette, DBCV and C_v. Local: type check and tests.
- **Oracle:** That parity run. UMAP cannot be parity-tested (different random start), so it is judged by the measures. It cannot settle whether topics are better.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | `umap-js` with cosine and a fixed seed | Fowler |
| 2 | Own HDBSCAN (excess of mass), with `min_samples` excluding the point itself as the `hdbscan` package does | Andre |
| 3 | Unicode word classes, stop words removed before n-grams, BERTopic's c-TF-IDF formula | Andre |
| 4 | The C_v token-order fix is its own commit after parity, because it changes a number | Fowler |
| 5 | Daily placement stays the saved-centroid rule already in `assign-story-topics.ts`; the BERTopic model artifact ends with the workers | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | `hdbscan-ts` | Uses squared distances, so it picks different clusters | Repairing its distance, stability and tree code, which is most of HDBSCAN | Andre |
| 2 | `hdbscanjs` | Builds the merge tree but never selects clusters | Writing selection ourselves anyway | Fowler |
| 3 | `clusternova` | Keeps every pair in memory (about 81 million at 9,000 points) and has one setting where two are needed | Forking and rewriting its core | Fowler |
| 4 | Louvain communities for topics | A method change with no evidence on our data | A judged comparison later, only if topics stay weak | Andre |
| 5 | Keep the Python workers | Python in the topic path | Nothing now; two languages for every later change | Fowler |
| 6 | DBSTREAM instead of HDBSCAN | The news study using it found online clustering well behind offline; DBSTREAM alone scored 0.16 adjusted mutual information, 0.57 at best after extra merging | Writing it ourselves, plus new thresholds | Andre, arXiv 2508.08272 |

### Row #8 - Strict tree with lasting IDs

- **Scope:** Each run loads the snapshot, places new stories into the tree by section 2.7, records changes and publishes the next snapshot.
- **Files touched:**
  - packages/assign-heir-ids/ (new: package.json, bun.lock, tsconfig.json, src/assign-heir-ids.ts, test/assign-heir-ids.test.ts)
  - services/cluster-stories/src/resolve-cluster-ids.ts
  - services/cluster-stories/package.json
  - services/cluster-stories/bun.lock
  - services/track-topics/src/read-story-clusters.ts
  - services/track-topics/src/read-story-facts.ts (new)
  - services/track-topics/src/link-story-events.ts
  - services/track-topics/src/link-story-sets.ts
  - services/track-topics/src/assign-event-topics.ts (new)
  - services/track-topics/src/record-graph-changes.ts (new)
  - services/track-topics/src/group-story-reports.ts (delete)
  - services/track-topics/src/match-topic-keys.ts
  - services/track-topics/src/fit-story-topics.ts
  - services/track-topics/src/form-story-topics.ts
  - services/track-topics/src/carry-story-topics.ts
  - services/track-topics/src/carry-event-digests.ts
  - services/track-topics/src/build-topic-map.ts
  - services/track-topics/src/create-topic-app.ts
  - services/track-topics/src/declare-topic-contracts.ts
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/src/record-topic-telemetry.ts
  - services/track-topics/src/read-previous-map.ts
  - services/track-topics/src/report/read-report-facts.ts
  - services/track-topics/src/report/render-events-tab.ts
  - services/track-topics/src/report/render-topics-tab.ts
  - services/track-topics/test/topic-structure.test.ts
  - packages/common-contracts/src/schemas/tree-change.schema.ts (new)
  - packages/common-contracts/src/index.ts
  - config/track-topics.json
  - .github/workflows/track-topics.yml
  - docs/architecture/track-topics.md
  - docs/reference/track-topics-api.md
  - docs/reference/api-routing.md
- **Acceptance gates:** Commit 1 moves the heir rule into the shared package with no behaviour change. Local: type checks and both services' tests. CI: full suite, then one dispatch on the branch: a second run on the same days changes no ID.
- **Oracle:** Every story in exactly one story cluster, every story cluster in exactly one event, every event in at most one topic, no ID reused; a cluster matching the newest member of a chain but below the founder floor starts a new event; a failed publish leaves the previous snapshot and the retry mints the same IDs. It cannot settle whether groupings are correct.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Story cluster membership comes from the `story-clusters` ledger rows of the window's days, read by name | Fowler, CLAUDE.md G12 |
| 2 | Event identity is anchored on its founder, with a lower founder bar than the recent-member rule; connected components never define membership | Andre, research anchor floor |
| 3 | Publish is the only commit point: change rows travel inside the snapshot they describe | Fowler, research: replay against the base |
| 4 | The last saved topic map is read once: its topic names and event digests carry over by member overlap; its IDs do not | Fowler |
| 5 | Shared entities come from row 13's spaCy facts; stories without facts use the existing event-anchor extractor | Andre |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Require every member to agree for events | Day one and day ten of one story differ | Fragmented events | Andre |
| 2 | Recompute IDs from the earliest member each run | A late report renames the event | Aliases for every late arrival | Story synthesis plan |
| 3 | A change ledger on `main` | About 1 MB of rows a day grows git history forever (estimate) | A ledger registration and a refile rule | Fowler, Andre |

### Row #9 - Event lifecycle, cold memory and activity

- **Scope:** Events taper through the 2.9 states by activity, leave a searchable signature when dormant, and come back under the same ID.
- **Files touched:**
  - services/track-topics/src/measure-event-activity.ts (new)
  - services/track-topics/src/set-event-state.ts (new)
  - services/track-topics/src/retire-dormant-events.ts (new)
  - services/track-topics/src/write-event-signatures.ts (new)
  - services/track-topics/src/recover-cold-events.ts (new)
  - services/track-topics/src/age-cold-months.ts (new)
  - services/track-topics/src/weigh-class-terms.ts
  - services/track-topics/src/grow-stored-tree.ts
  - services/track-topics/src/link-cluster-events.ts
  - services/store-graph/src/retire-graph-records.ts
  - services/store-graph/src/write-graph-aliases.ts
  - services/track-topics/test/topic-structure.test.ts
  - services/track-topics/test/topic-tree-lifecycle.test.ts (new)
  - config/track-topics.json
  - docs/architecture/track-topics.md
  - docs/architecture/topic-tree.md
- **Acceptance gates:** Local: type check and tests with in-memory clocks. CI: full suite.
- **Oracle:** An event with weekly reports stays hot between them; a state near a threshold does not flip back and forth; a report four months after dormancy gets the old event ID back; edges across months resolve through stubs; a copy or a replay does not change activity. It cannot settle the right thresholds.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Activity, adaptive tau and states per 2.9 | Research: natural decay, three clocks; Andre |
| 2 | Retirement needs both low activity and silence over the larger of 15 days and 3 tau | Andre |
| 3 | Recovery: search signatures by entities and terms, fetch only the months they name, compare anchors, then apply the same join rule | Research: cold recovery; long-gap term matching, newsLens (W17-2701) |
| 4 | Decay changes state, ranking and display, never whether an edge counts | Andre |
| 5 | Topic keywords weight each event by its activity, so a topic's words follow what is current | DBSTREAM fading, arXiv 2508.08272 |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A hard window: active 15 days, then cold | A slow story is cut mid-way and returns as a new event | One setting, no states | Andre |
| 2 | Keep every event hot with a small weight | Search, load and download grow every day | About 1.5 GB of vectors and text a year (estimate) | CLAUDE.md G12 |
| 3 | Search every cold month on each lookup | The read grows with every month | Up to about 170 MB per run at 12 months (estimate) | CLAUDE.md G12 |

### Row #10 - Event joins by fitted scorer, typed edges

- **Scope:** A logistic scorer, fitted from judged story-to-event cases with no human step, replaces the fixed join rule once it beats it; story clusters gain `follows` and `related` edges weighted by relation.
- **Files touched:**
  - services/track-topics/src/score-event-join.ts (new)
  - services/track-topics/src/fit-join-scorer.ts (new)
  - services/track-topics/src/weigh-shared-entities.ts (new)
  - services/track-topics/src/link-story-clusters.ts (new)
  - services/track-topics/src/link-story-events.ts
  - services/track-topics/src/draw-tree-cases.ts
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/src/record-topic-telemetry.ts
  - services/track-topics/package.json
  - services/track-topics/bun.lock
  - services/track-topics/test/topic-structure.test.ts
  - config/topic-join-scorer.json (new)
  - config/track-topics.json
  - config/topic-metrics.json
  - config/judges/content-similarity-judge.json
  - config/prompts/judge-topic-tree/relation.txt (new)
  - docs/architecture/track-topics.md
- **Acceptance gates:** Local: type check and tests. CI: full suite.
- **Oracle:** On at least `min_holdout_joins` held-out judged joins, the lower bound of an active scorer's precision is at least `precision_floor` at its cut; a failed audit restores the previous version; a `follows` cycle is refused; two story clusters with no shared entity get no edge; a `related` edge is never on a path. It cannot settle truth beyond the judge.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Features: both cosines, the average member cosine, TF-IDF cosine over words and entities, rarity-weighted shared entities, place match and event-time overlap (the countries and dates headlines and summaries state, read in one place so story facts can feed them), publication gap, log(1 + silence / tau), and the margin over the runner-up candidate | Research: admission scoring; arXiv 2101.11059, 2004.08123, 2304.04099 |
| 2 | Fit on the weekly fit run from `event_join` verdicts, including gaps of 15+ days; fit and held-out sets split by whole story; `ml-logistic-regression`; every version filed in L4 | Research, Andre |
| 3 | A version turns active only when its held-out precision lower bound reaches `precision_floor` and beats the fixed rule; the cut moves at most `max_cut_step` a week; a failed audit by the second judge rolls back | Andre |
| 4 | Splits and merges never copy old edges; they are re-checked | Research: corrections |
| 5 | Edge weight is the 2.2 relation score, never the join score; a view fades it by activity | Research: relation score is separate from same-event score; view weight is separate |
| 6 | The scorer joins hot events only; a dormant event comes back by the fixed rule, whatever the scorer says, instead of 2.9's one join rule | Row 9's lifecycle: no judged case can hold a dormant event, so no gate measures a scorer on one |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Fixed research weights (0.45 meaning, 0.30 entities, 0.25 frame) | Set for another embedding model and never fitted | None to run; accuracy unknown | Andre |
| 2 | Weights committed to config by a person or bot | A human step or a bot commit per fit | A commit path for the fit | Fowler |
| 3 | Link the three best matches, whatever their score | Invents links between unrelated developments | None; noisier graph | Andre |

### Row #11 - 5W1H per event

- **Scope:** Events gather their stories' facts into who, what, whom, where and when, and the model adds why and how.
- **Files touched:**
  - services/track-topics/src/summarize-event-facts.ts (new)
  - services/track-topics/src/explain-event.ts (new)
  - services/track-topics/src/create-topic-app.ts
  - services/track-topics/src/declare-topic-contracts.ts
  - services/track-topics/src/run-topic-job.ts
  - config/prompts/track-topics/explain-event.txt (new)
  - config/judges/content-similarity-judge.json
  - config/prompts/judge-topic-tree/fact-check.txt (new)
  - docs/architecture/track-topics.md
  - docs/reference/track-topics-api.md
- **Acceptance gates:** Local: type checks and tests with in-memory facts and recorded replies. CI: full suite.
- **Oracle:** An event with conflicting dates keeps each with its source; a single-report event asks no model and says "unknown". It cannot settle accuracy on news; `fact_check` verdicts measure it.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Who, what, whom, where and when come from row 13 facts, by majority over distinct contributions, with disagreements kept | Research: predicate-linked evidence |
| 2 | Why and how only for events with 2+ reports, schema-bound and fenced as data; events not asked say "unknown" | Andre |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A model call for all of 5W1H per story | Runner time | About 170 minutes a day (estimate) | Andre |

### Row #12 - Console topic page: quality, health and lineage

- **Scope:** A Topics tab on the Judgement page shows each level's climb number with every metric openable, tree health, trials, event lineage with a per-event story-cluster thread, and one day's story clusters.
- **Files touched:**
  - services/track-topics/src/write-topic-tree-view.ts (new)
  - packages/common-contracts/src/schemas/topic-tree-view.schema.ts (new)
  - packages/common-contracts/src/index.ts
  - config/ledgers.json
  - config/console/judgement.json
  - frontend/scripts/stage-publication.mjs
  - frontend/scripts/build-icons.mjs
  - frontend/src/lib/console/judgement/tabs.ts
  - frontend/src/lib/console/judgement/load-topic-records.ts (new)
  - frontend/src/routes/console/judgement/[[tab]]/+page.svelte
  - frontend/src/routes/console/judgement/TopicHealth.svelte (new)
  - frontend/src/routes/console/judgement/TopicQuality.svelte (new)
  - frontend/src/routes/console/judgement/TopicMetricTable.svelte (new)
  - frontend/src/routes/console/judgement/TopicLineage.svelte (new)
  - frontend/src/routes/console/judgement/TopicEventThread.svelte (new)
  - frontend/src/routes/console/judgement/TopicClusters.svelte (new)
  - frontend/src/lib/charts/d3/eventBands.ts (new)
  - frontend/src/lib/charts/d3/eventThread.ts (new)
  - frontend/src/lib/charts/d3/clusterSquares.ts (new)
  - frontend/src/lib/charts/d3/trialGains.ts (new)
  - frontend/tests/topic-tree.spec.ts (new)
  - frontend/tests/appearance-config.spec.ts
  - .github/workflows/track-topics.yml
  - docs/architecture/publishing/console.md
  - docs/concepts/console-design/the-mark-shapes-a-panel-may-reach-for.md
- **Acceptance gates:** Local: type check and the binding test. CI: full suite. Browser smoke and design review per [CLAUDE.md](../CLAUDE.md) sections 8 and 11.
- **Oracle:** Canary data renders every panel, including a split, an accepted and a rejected trial, a judged cluster, an event thread and an off-target metric; a new registry entry appears in its level table with no code change; a missing view file shows an empty state with no console error. It cannot settle whether the views are useful.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Order: off-target line naming every missed target; tree health (rules broken as the one large card, merges and splits, as-of time); one card per level (climb number, its trend with a mark at each kept trial, veto rows off-target first, "all N metrics" opening a full-width table: name and meaning, now, target, better, 30 days); latest 10 trials; lineage; "clusters on a day" | Susan, Jony |
| 2 | Levels, roles and targets come from the registry; watch rows never turn red; an unmeasured value shows a dash; climb scores sit on separate axes, topics with a chance line, and one line says the judge is a model; "weakest link", not "coherence" | Susan |
| 3 | Every trial is a row: its gain as a dot with its bootstrap interval against zero; filled with a check when accepted, hollow "not shown"; colour only when the interval excludes zero | Susan |
| 4 | Lineage: only events with 2+ reports, under topic headers with a summed topic line, the top `view_top_topics` topics and `view_events_per_topic` events by activity; thickness is that day's activity, so events taper; emerging starts with an open ring, active is solid, fading a tint, dormant a hairline, the state word at each band end; merges and splits curve into the heir with a sentence each | Jony, Susan |
| 5 | Opening an event shows 5W1H, its half-life and its thread: story clusters placed by time, `follows` solid above, `related` dashed below, each cluster's strongest link drawn and the rest on focus; widths compare one relation version only; under 640px a dated list | Susan |
| 6 | Clusters on a day: one row per multi-report story cluster, largest first, one square per report in time order; solid where the judge agrees, slashed for a report that does not belong, dashed for a missing one, grey where not judged; wholly missed groups listed; "N reports stood alone" | Susan |
| 7 | One hue (`chart-measure`); red and green only for verdicts, with a glyph; missing days hatched, a failed planted test marked X; before the first data, one sentence over full-height silhouettes; keyboard (Up, Down, Left, Right, Enter, Escape) and tap | Susan, Jony |
| 8 | Metrics and trials are read from their ledgers in the browser, like the other Judgement tabs; a capped view (lineage over `view_days`, threads, the last `view_cluster_days` of clusters with judge marks) is committed once a night | Fowler, CLAUDE.md section 4 |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A new `/console/topics/` page | Page names are listed in TypeScript and still mirrored in a Python contract | The same edit in two languages, plus their tests | Fowler |
| 2 | A force-directed story map | Position carries no meaning, nodes jump between builds, unreadable on a phone | The `d3-force` dependency | Jony, Andre |
| 3 | A Sankey for evolution | 30 day columns cannot be labelled | Nothing new; `d3-sankey` is installed | Jony |
| 4 | Fetch the view from the release at build time | Console panels read committed files | A CLAUDE.md section 4 change; saves about 25 MB of history a year (estimate) | CLAUDE.md section 4 |

### Row #13 - Story facts from the digest job

- **Scope:** The digest job saves each story's spaCy entities, who-did-what, where, when and a full-text fingerprint from its spaCy service, as a run artifact.
- **Files touched:**
  - services/digest-worker/src/analyze-digest-article.ts
  - services/digest-worker/src/extract-story-facts.ts (new)
  - services/digest-worker/src/prepare-digest-shard-work.ts
  - services/digest-worker/src/record-digest-shard.ts
  - services/digest-worker/package.json
  - services/digest-worker/bun.lock
  - services/digest-worker/test/analyze-digest-article.test.ts
  - packages/common-contracts/src/schemas/story-facts.schema.ts (new)
  - packages/common-contracts/src/index.ts
  - .github/workflows/digest.yml
  - .github/actions/run-digest-work-shard/action.yml
  - docs/architecture/track-topics.md
- **Acceptance gates:** Local: type checks and tests with in-memory sentences. CI: full suite. The text-analysis response for a long article stays under its byte limit.
- **Oracle:** Active and passive voice, negation, a plan ("will") and a relative date give the stated facts; entities keep their labels; an unsupported date stays unknown; two copies of one text share a fingerprint. It cannot settle accuracy on news.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Keep today's `entities` and sentences request; once every article has them, ask for `linguistic_tokens` in a second, time-limited request. Save the entities with labels; read the action from token dependencies, not `relations`, which run past the 15 s limit at about 7,000 words; the headline verb picks the main action; dependencies give negation and plans; `chrono-node` resolves dates against publication time and keeps precision | Andre, research: three clocks; review of #2855 |
| 2 | A MinHash fingerprint of the sanitized article text the job holds; when extraction cut the text it is marked partial and never suppresses a contribution; a mature library first (npm `minhash` is at 0.0.9) | Research: copy evidence, CLAUDE.md G8 |
| 3 | Each shard uploads its facts as an artifact kept 7 days; a topic run takes every one not in `consumed_facts`, since digest runs overlap; a lost artifact falls back to the event-anchor extractor | Fowler |
| 4 | Entities in the main action's `who` or `whom` join headline and summary names, which stay; the story row keeps only entity names, the verb, dates, flags and the fingerprint, since snapshots are public | Measured on 100 stories: every entity raised pairs sharing two names from 40 to 216, mostly unrelated; participants to 43 |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Call spaCy from the topic job on summaries | Puts Python back into the topic job and reads less text | No digest change; thinner facts | Fowler |
| 2 | Judge every near-copy pair | Judge time on a question the full text answers | A nightly queue and verdict step | Andre |

### Row #14 - Merge and split passes

- **Scope:** Each run re-checks the events and topics it touched, and merges or splits them once two runs agree.
- **Files touched:**
  - services/track-topics/src/revise-event-tree.ts (new)
  - services/track-topics/src/revise-topic-tree.ts (new)
  - services/track-topics/src/record-graph-changes.ts
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/src/create-topic-app.ts
  - services/track-topics/src/declare-topic-contracts.ts
  - services/track-topics/package.json
  - services/track-topics/bun.lock
  - services/track-topics/test/topic-structure.test.ts
  - config/track-topics.json
  - docs/architecture/track-topics.md
  - docs/reference/track-topics-api.md
- **Acceptance gates:** Local: type check and tests. CI: full suite.
- **Oracle:** In memory, a drifted story cluster splits off after two agreeing runs, not one; two founders grouped together merge with an alias; a proposal that disappears is dropped. It cannot settle whether a change was right; judged merge and split precision measure it.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Events: average-link clustering (`ml-hclust`) of touched events' story clusters on join scores, ignoring order; if the founder's part loses members that is a split, two founders in one part a merge | Andre; newsLens link, split and merge (W17-2701) |
| 2 | Merge candidates come from `related` edges and shared rare entities | Andre, arXiv 2508.08272 entity-term merges |
| 3 | A proposal is applied only when `merge_split_agreeing_runs` runs agree | Andre |
| 4 | Topics: merge on shared entity terms; split when the intruder test fails and HDBSCAN finds two sub-groups | Andre |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Re-check only recent joins | Slow drift survives | Less compute | Andre |
| 2 | Louvain over the edge graph | Connected links chain unrelated stories | A method change with no evidence | Andre |

### Row #15 - Topic names from noun phrases

- **Scope:** The model names each topic from noun-phrase candidates, and code checks the name before it is stored.
- **Files touched:**
  - services/track-topics/src/suggest-topic-names.ts (new)
  - services/track-topics/src/label-story-topic.ts
  - services/track-topics/src/check-generated-text.ts
  - services/track-topics/src/create-topic-app.ts
  - services/track-topics/src/declare-topic-contracts.ts
  - config/prompts/track-topics/label-topic.txt
  - config/prompts/judge-topic-tree/name-coverage.txt (new)
  - config/judges/content-similarity-judge.json
  - config/track-topics.json
  - services/track-topics/test/topic-outputs.test.ts
  - docs/architecture/track-topics.md
- **Acceptance gates:** Local: type check and tests with recorded replies. CI: full suite.
- **Oracle:** A name with a proper noun no member mentions is refused; a duplicate of a neighbour's name is refused; a refused name falls back to the top phrase. It cannot settle whether a name reads well.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Candidates are headline noun phrases (`compromise`, already installed) and topic keywords; the model picks or edits to at most 4 words, with neighbouring topics' headlines as contrast | Andre, newsLens naming (W17-2701) |
| 2 | Every proper noun appears in member text and no two topics share a name | Andre |
| 3 | A different model family audits coverage on headlines the namer never saw | Andre |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Score phrases without a model (newsLens) | Stiffer names | No model calls | Andre |
| 2 | Free model naming | Names can state what no story says | A judge check after the fact | Andre |

### Row #16 - Place new stories after every digest run

- **Scope:** A short topic run after each digest run embeds the new stories, places them in events and topics, updates states and publishes the next snapshot.
- **Files touched:**
  - .github/workflows/place-stories.yml (new)
  - .github/workflows/track-topics.yml
  - .github/actionlint.yaml (new)
  - frontend/scripts/test-scope.ts
  - services/track-topics/src/place-new-stories.ts (new)
  - services/track-topics/src/run-tree-placement.ts (new)
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/src/run-tree-build.ts
  - services/track-topics/src/create-topic-app.ts
  - services/track-topics/src/create-topic-event.ts
  - services/track-topics/src/declare-tree-stage-contracts.ts
  - services/track-topics/src/build-metric-rows.ts
  - services/track-topics/src/report/read-quality-facts.ts
  - services/track-topics/src/hold-tree-decisions.ts
  - services/track-topics/src/view-run-tree.ts
  - services/track-topics/test/topic-tree-snapshot.test.ts
  - services/track-topics/test/topic-quality.test.ts
  - services/track-topics/test/tree-judging.test.ts
  - docs/architecture/track-topics.md
  - docs/architecture/topic-tree.md
  - docs/how-to/run-the-gates.md
  - docs/reference/github-actions.md
  - docs/reference/track-topics-api.md
- **Acceptance gates:** Local: type check and tests. CI: full suite, then one dispatch on the branch: a run takes at most 15 minutes (estimate) and changes no existing ID.
- **Oracle:** In memory, a new story joins its event and the event keeps its ID; a run whose base moved retries once; no model is asked; neither the full fit nor the judge runs. It cannot settle runner time on a busy day.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Starts when each digest run finishes, in the same concurrency group as the nightly run | Fowler |
| 2 | No model calls and no full fit: only embedding, joins, saved-centroid placement, states and metrics; names, event digests, judging, merge and split, fit and the console view stay nightly | Fowler, Andre |
| 3 | Publication never waits on it; a failed run leaves the last snapshot and the next run catches up | Fowler |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Place once a day, as today | Today's stories have no event or topic until the next night | Less runner time | Susan |
| 2 | A job inside the digest workflow | Ties publishing to topic code and delays the Pages publish | One workflow fewer | Fowler |

### Row #17 - Hot-topic pill on the home page

- **Scope:** Rank hot topics and events by 2.12, commit the small list of pilled stories, and show one pill on their home-page cards.
- **Files touched:**
  - services/track-topics/src/rank-hot-topics.ts (new)
  - services/track-topics/src/write-hot-stories.ts (new)
  - services/track-topics/src/place-new-stories.ts
  - services/track-topics/src/draw-tree-cases.ts
  - services/track-topics/src/build-metric-rows.ts
  - config/judges/content-similarity-judge.json
  - config/prompts/judge-topic-tree/pill-check.txt (new)
  - packages/common-contracts/src/schemas/hot-stories.schema.ts (new)
  - packages/common-contracts/src/index.ts
  - config/track-topics.json
  - .github/workflows/place-stories.yml
  - .github/workflows/pages.yml
  - frontend/scripts/stage-publication.mjs
  - frontend/src/lib/data/load-hot-stories.ts (new)
  - frontend/src/lib/components/InfoPopover.svelte (new)
  - frontend/src/lib/components/HotTopicPill.svelte (new)
  - frontend/src/lib/components/ClassifierPills.svelte
  - frontend/src/lib/components/DigestItem.svelte
  - frontend/src/routes/+page.svelte
  - frontend/src/styles/tokens.css
  - frontend/tests/hot-topic-pill.spec.ts (new)
  - docs/architecture/track-topics.md
  - docs/concepts/design-system.md
- **Acceptance gates:** Three commits: extract the popover unchanged, fix its tap, add the pill. Local: type check and the binding test. CI: full suite. Browser smoke and design review per [CLAUDE.md](../CLAUDE.md) sections 8 and 11, both themes and a narrow screen.
- **Oracle:** A topic over `activity_ratio` with 5 outlets pills its stories; copies from one outlet do not; a hot topic stays hot down to `exit_ratio`; no pill before the gate passes; a stale or missing list shows no pill and no console error; a tap opens the tooltip and a second tap closes it. It cannot settle whether readers care.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | Solid "Hot topic" with a flame icon, first in the trailing pill group, theme tokens for both themes; at most one per card; wraps on phones; home page only | Susan |
| 2 | Tooltip states the rule's inputs: topic name (event headline for a hot event), "18 reports from 9 outlets in 48 hours, up from 4", "Counted to 26 Dec 23:30 UTC" | Susan |
| 3 | Only names that passed the row 15 checks are shown; the text is escaped | Andre, CLAUDE.md G11 |
| 4 | The list holds, per hot topic or event, its name, report and outlet counts now and before, and the counting time, plus the pilled story IDs from the last `pill_days`, each naming its entry; older than `stale_after_hours` shows nothing | Fowler, CLAUDE.md section 4 |
| 5 | The 2.12 gate switches the pill on; no one switches it by hand | Andre, Susan |
| 6 | Fix the shared popover: a tap opens it on focus and the click closes it again | Susan |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Add topic fields to the published day | Rewrites published days after they ship | A payload version and migration | Fowler |
| 2 | Call the largest topics hot | Big topics stay hot and breaking news never does | A simpler rule | Andre |

### Row #18 - A second topic for an event that clearly fits two

- **Scope:** An event in a topic may also be in one other topic that its own headlines name. Its stories take both, the console names the second and a watch metric counts them. The hot-topic pill reads the primary topic only.
- **Files touched:**
  - services/track-topics/src/mark-second-topics.ts (new)
  - services/track-topics/src/measure-second-topics.ts (new)
  - services/track-topics/src/declare-tree-settings.ts
  - services/track-topics/src/declare-topic-tree.ts
  - services/track-topics/src/declare-tree-records.ts
  - services/track-topics/src/map-tree-records.ts
  - services/track-topics/src/build-topic-map.ts
  - services/track-topics/src/create-topic-app.ts
  - services/track-topics/src/place-new-stories.ts
  - services/track-topics/src/place-stored-events.ts
  - services/track-topics/src/declare-view-facts.ts
  - services/track-topics/src/read-view-facts.ts
  - services/track-topics/src/draft-view-lineage.ts
  - services/track-topics/src/name-view-records.ts
  - services/track-topics/src/measure-run-quality.ts
  - services/track-topics/src/run-topic-job.ts
  - services/track-topics/test/hot-topics.test.ts
  - services/track-topics/test/run-tree-job.ts
  - services/track-topics/test/topic-quality.test.ts
  - services/track-topics/test/topic-tree-rules.test.ts
  - services/track-topics/test/topic-tree-snapshot.test.ts
  - services/track-topics/test/topic-tree-view.test.ts
  - packages/common-contracts/src/schemas/topic-tree-view.schema.ts
  - config/track-topics.json
  - config/topic-metrics.json
  - frontend/scripts/canary-day/file-topic-tree.ts
  - frontend/src/routes/console/judgement/TopicHealth.svelte
  - frontend/src/routes/console/judgement/TopicLineage.svelte
  - frontend/src/routes/console/judgement/TopicEventThread.svelte
  - docs/architecture/topic-tree.md
  - docs/architecture/track-topics.md
  - docs/architecture/publishing/what-the-topics-tab-draws.md
  - docs/reference/track-topics-api.md
- **Acceptance gates:** Local: type checks and the topic tests. CI: full suite. Browser smoke and design review per [CLAUDE.md](../CLAUDE.md) sections 8 and 11.
- **Oracle:** In memory, an event whose headline says every word of another topic's name, at or above that topic's cut-off, gets it as second; words split across headlines, a keyword-named topic, the primary's name or a topic with no events never count; a placement run publishes it; an older view still reads; a second topic earns no pill; a carried second topic takes tonight's name and goes once its topic has only a keyword title. It cannot settle how often headlines name a topic; the share watches it.

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The tree stays strict: `member_of` is the one primary topic. The second is `also_in` on the event node, not an edge; navigation and tree metrics read the primary | 2.2: one active `member_of` per source |
| 2 | A second topic has a real name and events of its own, differs in name from the primary, has every word of its name in one headline of the event (`tree.second_topic_name_share`, 1) and holds the event at or above its cut-off; the closest wins | Production tree 2026-12-28, judged by headline: 4 of 4 links right, and 27 of 30 sampled events passing the same test on their own topic |
| 3 | The map run chooses every event's second topic again after fits, merges and splits; a placement run only for the events it changed | Fowler, row 16 |
| 4 | A topic's activity counts only the events it is the primary topic of, and the pill reads the primary topic only | Row 17 |

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | A second `member_of` edge | Breaks the one-parent rule the graph store enforces | A graph schema migration of every stored snapshot | Fowler |
| 2 | Cut-off and margin only | A cut-off is a topic's loosest 5%, so 1 in 5 events would get one | No new setting | Andre |
| 3 | Derive it wherever it is read | Every reader needs event vectors, and the console and the metric could disagree | No new node prop | Fowler |
| 4 | Similarity alone: a percentile of the topic's own events and a margin below the primary | Judged by headline, clearly right for 4 of 72 links at the 75th percentile and 0.01, and none of 20 at the 90th: names are narrower than what their events hold | Two settings, no headline test | Production tree 2026-12-28 |
| 5 | Two words of the name in a headline | 153 links, 7 of 40 sampled clearly right | `second_topic_name_share` below 1 | Production tree 2026-12-28 |
| 6 | Pill a story for either of its event's topics | A wrong second link would put a hot badge on the wrong story | A fallback in the pill | Row 17 |

## 4. Research coverage (review checklist)

| Id | Research practice | Where | Departure |
| --- | --- | --- | --- |
| P1 | Stable identity allocated once, reused on replay, aliases on merge | 2.1, rows 6, 8 | Story clusters keep today's UUIDs, not ULIDs |
| P2 | Frozen representation per revision, never silently replaced | 2.3, row 5 | Text is the published headline and summary |
| P3 | Hybrid dense and keyword retrieval with rank fusion, including this run's new items | 2.7 R2, rows 5, 8 | LanceDB tokenizer instead of spaCy lemmas |
| P4 | Every member checked before joining one occurrence | 2.7 R1 | Identical headlines merge without the check (row 2 samples them) |
| P5 | Founder anchor, centroid over contributions only, copies add no vote | 2.7, row 8 | - |
| P6 | Uncertain copies pending until evidence settles them | 2.7, row 13 | Near copies count until a full-text fingerprint matches; no show, hide or drop on pages |
| P7 | Typed, directed, evidenced edges; unknown direction kept apart; no cycles; relation score separate from same-event score | 2.2, rows 6, 10, 13 | Relation score is shared-entity overlap until judged edges justify more |
| P8 | Branching and convergence; a path is only a view | rows 12, 14 | Reading paths out of scope |
| P9 | Versioned corrections: reassign, split, merge, retract; not new reporting | 2.5 `tree-change`, rows 8, 10, 14 | - |
| P10 | Three clocks | rows 9, 13 | - |
| P11 | Exponential activity decay over new reporting | 2.9, row 9 | tau adapts to each event's own rhythm |
| P12 | 15-day configurable active search, not a deletion deadline | 2.9, row 9 | Activity states; 15 days is the minimum silence, not a cut |
| P13 | Monthly cold store, anchor lookup, exact rescore, recovery | row 9 | A kept term signature names which months to read, instead of IVF-PQ |
| P14 | Manifest, immutable versions, publish only valid, keep previous, never start empty, never merge LanceDB folders | 2.4, row 4 | Snapshot as release assets, not S3/R2 |
| P15 | Compaction changes no identity; new rows searchable before indexing | row 5 | - |
| P16 | Extend the existing judge; blind, versioned questions; one review of contradictions; split fit and holdout by story | rows 2, 10 | - |
| P17 | Metrics E1, E6-E10, E12, E13, E15, E16, E22-E26, E28, E29, E31 | 2.10, 2.11, rows 1, 2, 9 | E2-E5, E11, E14, E17-E21 out of scope; E27 has no GLiNER |
| P18 | Topics found automatically | 2.7 R3, 2.12 | Public promotion by rule (runs and size), not by review |
| P19 | GLiNER frames preferred over the model's | row 13 | spaCy relations; no second Python service |
| P20 | Thresholds need their own evidence | rows 2, 10 | Research values are starting settings only |

## 5. Paper coverage

| Id | Source | Adopted (where) | Not adopted, and what it costs |
| --- | --- | --- | --- |
| Q1 | [USTORY](https://arxiv.org/abs/2304.04099) | Runner-up margin (row 10); unplaced events re-clustered (R3); time-aware state (2.9) | Theme-weighted sentences (2-4 B-Cubed points in their study); we embed short summaries, so it needs full-text vectors |
| Q2 | [newsLens](https://aclanthology.org/W17-2701.pdf) | Long-gap matching by terms (row 9); link, split and merge by members (row 14); noun-phrase names (row 15) | Louvain on a keyword graph; topics stay HDBSCAN |
| Q3 | [Batch news clustering](https://arxiv.org/abs/2004.08123) | Logistic similarity (row 10); re-opening members when a new story matches (R2, row 14) | Per-batch Louvain; cross-language linking (one language today) |
| Q4 | [Entity-aware clustering](https://arxiv.org/abs/2101.11059) | Sparse, dense and time features (row 10); B-Cubed and CEAF-e (2.10) | Fine-tuned entity-aware encoder; needs labelled training data |
| Q5 | [Narrative survey](https://arxiv.org/abs/2302.08351) | Weakest-link coherence and coverage (2.10); no fixed time penalty (2.9) | Graph edit distance; needs a gold graph |
| Q6 | [Story identification](https://arxiv.org/abs/2508.08272) | Fading keywords (row 7); merges on entity terms (row 14) | DBSTREAM (row 7) |
