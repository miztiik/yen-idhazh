# How the local cluster API proposes event membership

**Last Updated**: 2026-12-28

How does a job compute event groups without giving the model ownership of
published state? One Bun listener serves both guarded membership and the
canonical nightly draw. It proposes state; Assembly alone may accept it.

## Execution boundary

`config/cluster-stories/settings.json` selects a strict recipe beneath
`config/cluster-stories/presets/`. Digest, recovery and the nightly draw use
the same configured recipe. It encodes the headline and complete published
summary as one input, with optional separate headline vectors, through the
[owned text encoder](text-encoder.md). The job selects the encoder preset at
startup; requests cannot choose a destination, model, executable or file.
The cluster package installs no inference stack. Prepare the encoder's
verified artifacts and use its native task owner to start a cluster command.

The Publisher uses `services/cluster-stories/src/own-story-services.ts` to
supervise the owned `text-encoder`, `top-stories`,
and `cluster-stories` listeners and supplies a private `0o600` binding file
under `backend/var/`. The cluster listener verifies the preset bytes, the
encoder's leased health and its declared batch bound before serving work. The
supervisor checks the cluster lease, direct child PIDs, normalized recipe hash,
encoder identity and loopback Top stories readiness, and reaps children in
reverse startup order on normal or exceptional exits. All listeners bind
loopback, reject browser origins and foreign hosts, disable redirects and cache
nothing. Typed CloudEvents carry only counts, timings, refusal codes and trace
relationships, never text, vectors, input identities or leases. Downstream
encoder and Top stories requests inherit the cluster operation's trace. The
cluster listener runs on the [shared server code](../reference/serve-pipeline-apis.md#diagnostics-and-current-task-evidence),
which logs every request it answers.
Native callers can import the same owner and its request contracts from the
cluster package; they do not need a separate story-service client.

Council calls `/api/2026-12-06/draw-story-pairs` from its native encoder task.
Digest assembly, conflict rebuilds and Recovery call
`/api/2026-12-28/assemble-story-day`, which reads committed earlier digests and
accepted `published` and `story-clusters` state from a confined `backend/var/`
base directory, computes fresh canonical-URL admissions with pinned Unicode
15.0 `containsPublishedAlnum`, enforces monotonic UTC cutoffs and check-only or
backfill clock suppression, runs `clusterWindow`, projects `same_story_as`,
`also_covered_by`, `also_ran_earlier` (`project-story-groups.ts`, capped at
`EARLIER_OUTLETS_MAX = 3`),
[`newsrooms_previous_day` and `story_newsrooms`](#newsrooms-on-the-previous-day),
calls `services/top-stories` over loopback
(`request-top-stories.ts`), settles candidate UUID lifecycle changes
(`settle-story-clusters-candidate.ts`) and returns a generic `PreparedStoryDay`
payload. Once `digest.json` is written, the publisher
([`stage-story-clusters-evidence.ts`](../../services/digest-publisher/src/stage-story-clusters-evidence.ts))
calls
`/api/2026-12-28/record-story-clusters` on the same warm cluster listener,
which persists or reuses the verified `story-clusters` Parquet file through
`@idhazh/ledger-file-writer` inside a confined `state/` or `backend/var/` path
and returns its relative path and SHA-256 receipt with no subprocess spawns.
Canary fixture builds invoke `project-story-groups.ts` offline over
pre-encoded 384-dim browser vectors without starting the 768-dim encoder. The
cluster's stdin only signals parent lifetime. Article text crosses only in a
validated request body, not in arguments, URLs or logs. A failed operation or
forced cleanup stays an error. A request whose caller leaves, or that is still
running when the listener closes, is cancelled on every route: its encoder
Top stories call and scoring stop, and it ends in
one `failed` event with code `CLIENT_LEFT` (an event code only; nothing is sent
to a caller that has gone). That is not an encoder failure, so the listener
stays ready, and shutdown does not wait for the work.

Requests contain a finite article window and one trusted UTC cutoff.
The window preserves the original item IDs and keeps the newest placement
of each ID. Legacy placements carry a matching vertical prefix; current
`article-` IDs carry no vertical. Sections and tags do not enter scoring.
Item and potential-pair limits are checked before encoding. Text, encoder
batch, response, request, startup, shutdown and candidate-state limits are
committed settings. Normalized `recipe_sha256` hashes every clustering policy knob, draw setting
and `allow_undated_same_day` so recipe identity moves whenever a membership or
draw rule changes. `score_sha256` hashes only what scores a pair or admits it (encoder
model and prefix, representation, vector format, cosine weight, identical-title rule,
time window and undated admission); the similarity judge names its scorer and drift
pool with it. The current recipe declares `draw_near_floor_min`
independently; older recipe inputs with `verification.candidate_floor` are
read only to preserve the same Council draw stratum. Unusable summaries,
undated earlier-day reports (or undated same-day reports when
`allow_undated_same_day` is off), out-of-window reports and encoder skips
remain explicit. Encoder transport or identity failure refuses the operation and
marks the listener failed. The service returns no vectors.

## One policy, two callers

`services/cluster-stories/src/score-story-window.ts` supplies both routes
with the same admitted window, cross-day time and URL vetoes, reduced-headline
figure checks, and float-vector cosine.
Headline matching and anchor extraction use pinned Unicode 15.0 rules
regardless of the runner.
The membership operation (`cluster-story-members.ts`, `evaluate-story-merge.ts`)
adds clone-deduplicated local `k`-neighbor hubness
scaling (`adjust-story-hubness.ts`), guarded centroid checks, a same-outlet
floor margin, asymmetric event-anchor contradiction, backdrop/forum demotion and
bilateral-counterpart corroboration checks (`extract-event-anchors.ts`,
`compare-event-anchors.ts`), and complete-link raw-cosine diameter bounds.
The small stored vectors still serve browser search, not published grouping.
Pair cosines are bounded at the mathematical endpoints before the draw,
so rounding cannot make identical vectors fail the response contract.
Full membership includes earlier placements before outlet deduplication
and capped reader links. Lead signals keep their existing meaning: undated
same-day placements admitted under `allow_undated_same_day` never displace a
`time_source: "feed"` anchor or lead, commentary/opinion feeds and prefixes
sort behind hard-news members, multi-item clusters (`>= 3` today reports) gate
anchor selection on intra-cluster centrality (`anchor_centrality_floor_delta`),
and `anchor_opinion_penalty`, in 0 to 1 `rank_score` units, breaks close ties
against opinion-classified items.

The draw operation deduplicates canonical pairs across cross-outlet pairs and
same-outlet folds (`same_outlet_fold`), stratifies across cluster-decision
strata (`accepted_merge`, `title_relaxed_merge`, `same_outlet_fold`,
`anchor_vetoed`, `near_floor_rejected`), and returns a cross-outlet histogram,
sampled pairs, `DrawSampling` slice bounds, and `ScorePool` stratum
denominators using unadjusted `cosine * cosine_weight` scores while retaining
anchor-vetoed cross-outlet pairs in the pool. Bun's
nightly preparation owns the native
pair, histogram and manifest files, but takes the sample from this API.
The selected recipe supplies the upper floor; the caller supplies the lower
threshold and compatible feedback from the same scorer. Council never
assigns membership or edits the publication floor.

Digest, the TypeScript Top stories payload, leads, watchlist and browser
search keep their shapes. Old observations stay at their original addresses.
Membership replies also include defaulted, non-persisted `diagnostics`:
encoding and clustering timings,
`vector_cache_hits`, accepted merge counts by trigger (`headline`,
`singleton_cosine`, `centroid_guard`, `title_relax`), distinct witness-pair
veto counts by guard (`merges_vetoed_by_guard`: `anchor`, `same_outlet`,
`diameter`),
and intrinsic geometry readings over today's admitted full vectors
(`silhouette_grouped`, `silhouette_all`, `davies_bouldin_index`,
`calinski_harabasz_index`, `dbcv_index`, `hubness_skewness_k10`).
`services/cluster-stories/src/measure-cluster-quality.ts` computes those
intrinsic readings alongside extrinsic partition metrics (`b_cubed_precision`,
`b_cubed_recall`, `b_cubed_f1`, `ceaf_e_f1`, `overlap_pair_f1`,
`mixed_event_cluster_rate`) for offline and regression checks.

The four historical Stage-2 columns remain required by the `story-clusters`
row and are still read by older Console views and compaction. New ledger rollups
write zero to those columns at the compatibility boundary; they are not live
cluster diagnostics or evidence that a verifier ran.

## Newsrooms on the previous day

The kept story of each group (`same_story_as` null) records two counts in the
digest day. `newsrooms_previous_day` lets a page say whether a developing story
has more or fewer newsrooms than before. When earlier reports within
`window_hours` link into today's story, the latest earlier day holding one is
taken, and its whole story counts: the linked reports and every report filed
under the same `same_story_as` head in that day's file. `story_newsrooms` counts
the newsrooms on today's group together with that earlier day's story, each
newsroom once. A newsroom is a feed's `publisher_id` in `config/sources.json`,
or the feed's own id where it has none (`read-feed-newsrooms.ts`), so two feeds
of one publisher count once.

`count-story-newsrooms.ts` does the counting, and the Top stories request takes
each group's `newsrooms_today` and `story_newsrooms` from the same function, so
the reason sentence and the day file cannot disagree. `newsrooms_previous_day`
is null when no earlier report links. A folded story has neither count, and a
story this run did not assess keeps what it had recorded.

## Candidate UUID evidence

The request carries the accepted base, delivery identity, admitted fresh
canonical keys and a validated accepted active slice. The service derives
canonical groups from full computed membership. Repeated placements count
once, with item ID breaking a placement tie.

The cluster resolver proposes deterministic UUIDv5 assignments,
active evidence and lifecycle changes. Only fresh admissions extend clocks.
Replay keeps clocks; expiry excludes an identity at its deadline.
One-to-one shared-key matching preserves an identity across anchor changes
and UTC rollover. Splits preserve inherited acceptance times; merges
identify their surviving UUID. A key that this run placed in no group stays
only with its own cluster, and only while it was accepted less than
`inactivity_hours` before the cutoff, so an absorbed cluster's unplaced keys
leave the active slice. A cluster with no placed key and no recent key keeps
what it has until it expires, because a live cluster must hold a key and a
merge can leave its clock later than its newest member. Untouched clocks
remain in the candidate.

The reply binds all changes to the caller's base, cutoff and delivery. The
publisher binds the typed observation to the exact digest and its execution
receipt. A conflict reads the winning base before overlaying saved worker
bytes and recomputes derived coverage within the remaining publication
budget. Replays, historical recovery and check-only runs cannot refresh a
UUID. The [`story-clusters` ledger](contracts/ledger-registry.md#cluster-observations)
holds the active slice and same-day lifecycle together.
There is no service state file, publication writer or accepted-state cache.

The [owned-listener checks](../how-to/run-the-gates.md#native-text-encoder)
exercise the routes with the configured encoder and Top stories listener. The
native Publisher race checks UUID adoption after retry against a disposable
origin. The Council check exercises its own draw and generated files.

## Retry cost and vector reuse

When another job moves `main`, the publisher may have to rebuild against
the new base. Re-encoding unchanged texts on every conflict retry can
consume the
[30-minute publication budget](publishing/committing.md#the-deadline-bounds-retries)
before a push lands.

`services/cluster-stories/src/cache-story-vectors.ts` maintains a bounded
private vector cache under `backend/var/cluster-stories/vector-cache/`,
keyed by SHA-256 over the verified encoder identity, vector role (`full` or
`title`) and input text. Entries and the `index.json` least-recently-used
manifest write via atomic temp-file-plus-rename and stay within
`max_vector_cache_entries` in `config/cluster-stories/settings.json` (`0`
disables reuse through configuration alone). Missing, corrupt or mismatched
entries degrade to a cache miss and re-encode without failing the request.
The cache stores verified numeric vectors only - never raw text, item IDs,
skips, cluster membership or UUID state - so conflict rebuilds reuse
unchanged vectors with zero new encoder forwards while recomputing
membership, UUID lifecycle changes and candidate observations fresh from
the winning base.

## Design rationale

The API and nightly draw share the membership scorer so their pair rules
do not drift. The encoder runs in a separate owned process so Assembly
does not load the inference stack, and the browser receives neither service
nor clustering vectors.
The worker thread keeps the HTTP listener responsive during scoring without
adding another process or keeping state between requests. Reporting
`silhouette_grouped` separately from `silhouette_all` prevents high
singleton share (`s(i) = 0`) from masking smeared multi-item clusters, and
tracking vector-cache entries through a bounded `index.json` manifest keeps
every read fixed-size without directory scans. The native service
and encoder are loaded only for a draw, leaving sparse judging and collection
independent of their runtimes and model assets.
An ordinary refused startup is filed once as failed preparation; successful
cleanup does not repeat it or prevent an independent judge from preparing.
Cancellation, ownership-integrity and cleanup failures remain fatal.

### Why the previous day's count is stored

The digest day keeps at most three earlier outlet names (`also_ran_earlier`),
and only for the reports that linked. A page cannot count the previous day's
newsrooms from it, and grouping already holds every earlier file it needs.

### Why unplaced keys do not travel

Moving every unplaced key to the surviving cluster lets clusters chain: each
merge carries the absorbed cluster's old keys forward, so one cluster keeps
growing with reports no run grouped there. Moving them only when most of a
cluster's members moved would not stop a slow chain.

### One draw request, one committed limit

The Council asks for a day's draw in one request and waits for one reply, and
`request_timeout_ms` in `config/cluster-stories/settings.json` (15 minutes) is
the only limit on that wait. The reply cannot come sooner: the draw samples
pairs in proportion across similarity bands and records each pick's chance,
which needs every text encoded and every candidate pair scored first. That took
about 5 to 7 minutes on a slow runner.

Bun's `fetch` cuts any request that receives no bytes for four to five minutes,
whatever limit the caller sets. Measured 2026-12-15 with Bun 1.3.13: the cut
counts whole-minute ticks from the process's first request, so a draw was cut
about 296 s after it was sent; numeric `timeout` values are ignored; bytes reset
the cut only when sent far more often than every 240 s; and `timeout: false`
against a listener with `idleTimeout: 0` held a silent 15-minute request until
its reply at 905 s (Windows). On the Linux runner a plain `fetch` with its own
600 s limit was cut at 300.0 s, and `requestClusterDraw` held a 330 s silence
and returned its reply. `requestClusterDraw` is the one
place that sends a draw, and it passes `timeout: false`, as does the TypeScript
cluster client, so the committed limit is the only limit. A draw that reaches
it fails as `ClusterDrawTimeout`, and the helper cancels the abandoned request
instead of encoding on, so the failure does not hold up shutdown. That date is
repaired on a later night and the other tenant still judges. The cut cannot be
shortened for a test, so a draw call that skips `requestClusterDraw` would be
cut at five minutes on a slow runner and no test would say so.

The setting has other readers, so the limit moves for all of them together: the
Digest's cluster client
([`own-story-services.ts`](../../services/cluster-stories/src/own-story-services.ts))
uses it as its default request limit, the helper as its own
per-request deadline, and `requireClusterPlanningFit` adds it once per date to
the Council planning bound (two dates at 15 minutes need 36.83 minutes of the
45 allowed). The Digest's slowest measured first call was 505 s, 56 percent of
the limit, and a full 15-minute first call still fits the assemble job's
60-minute bound (about 21.5 minutes, an estimate).

Rejected, each for one reason:

- **A heartbeat** keeps bytes flowing, but a status line already sent cannot
  become a failure, so failures would move into a 200 body: a change to the
  reply contract.
- **An asynchronous draw** (start, then poll) needs about 300 lines, 250 lines
  of tests and a second contract to avoid one request option.
- **A retry** repeats all the work, and a slow runner is slow again.

## See also

- [../reference/api-routing.md](../reference/api-routing.md) - exact dated operations.
- [publishing/autotune-content-similarity.md](publishing/autotune-content-similarity.md) - the guarded membership rule.
- [publishing/how-the-content-similarity-judge-follows-its-thresholds.md](publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - nightly draw and judge provenance.
- [text-encoder.md](text-encoder.md) - verified encoder assets and owned lifecycle.
