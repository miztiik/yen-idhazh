# How the local cluster API proposes event membership

**Last Updated**: 2026-12-08

How does a job compute event groups without giving the model ownership of
published state? The cluster service runs the guarded centroid policy and
the canonical nightly draw through the common Python host. It proposes
state; Assembly alone may accept it.

## Execution boundary

`config/cluster-stories/settings.json` selects a strict recipe beneath
`config/cluster-stories/presets/`. Digest, recovery and the nightly draw use
the same configured recipe. It encodes the headline and complete published
summary as one input, with optional separate headline vectors, through the
[owned text encoder](text-encoder.md). The job selects the encoder preset at
startup; requests cannot choose a destination, model, executable or file.
The cluster package installs no inference stack. Prepare the encoder's
verified artifacts and use its native task owner to start a cluster command.

The TypeScript task owner starts the encoder and supplies a private binding
before the cluster caller starts its listener. The caller checks that the
binding matches its recipe and the encoder's live PID and identity. Cleanup
stops the cluster child before the encoder, including exceptional exits.
Both listeners bind loopback, reject browser origins and foreign hosts,
disable redirects and cache nothing. Typed CloudEvents carry only counts,
timings, refusal codes and trace relationships, never text, vectors, input
identities or leases. Encoder requests inherit the cluster operation's trace.

Council's Bun caller uses the existing native encoder task callback to own
the Python cluster child directly. It admits the child's leased health
identity, then posts request data to the existing dated draw route; no draw
text crosses a process command line, URL or stdin/stdout bridge. The cluster's
stdin remains only a parent-lifetime pipe. Closing it and verifying child exit
precedes encoder shutdown. A failed operation or failed forced cleanup stays
an error. Digest and recovery retain their existing Python caller.

Requests contain a finite article window and one trusted UTC cutoff.
The window preserves the original item IDs and keeps the newest placement
of each ID. Legacy placements carry a matching vertical prefix; current
`article-` IDs carry no vertical. Sections and tags do not enter scoring.
Item and potential-pair limits are checked before encoding. Text, encoder
batch, response, request, startup, shutdown and candidate-state limits are
committed settings. Unusable summaries, absent times, out-of-window reports
and encoder skips remain explicit. Encoder transport or identity failure
refuses the operation and marks the listener failed; it does not choose
another model. The service returns no vectors.

## One policy, two callers

`backend/idhazh/similarity/group_story_window.py` owns the moved pair vetoes
and guarded centroid. The API supplies checked in-memory float vectors.
The small stored vectors still serve browser search, not published grouping.
Pair cosines are bounded at the mathematical endpoints before the draw,
so rounding cannot make identical vectors fail the response contract.
Full membership includes earlier placements before outlet deduplication
and capped reader links. Lead signals keep their existing meaning.

`backend/idhazh/similarity/draw_story_window.py` owns canonical-pair
deduplication, histogram and selection. The API returns only sampled pairs
and their slice provenance. Bun's nightly preparation owns the native
pair, histogram and manifest files, but takes the sample from this API.
The selected recipe supplies the upper floor; the caller supplies the lower
threshold and compatible feedback from the same scorer. Council never
assigns membership or edits the publication floor.

Digest, the TypeScript Top stories payload, leads, watchlist and browser
search keep their shapes. Old observations stay at their original addresses.

## Candidate UUID evidence

The request carries the accepted base, delivery identity, admitted fresh
canonical keys and a validated accepted active slice. The service derives
canonical groups from full computed membership. Repeated placements count
once, with item ID breaking a placement tie.

`resolve_cluster_ids.py` proposes deterministic UUIDv5 assignments,
active evidence and lifecycle changes. Only fresh admissions extend clocks.
Replay keeps clocks; expiry excludes an identity at its deadline.
One-to-one shared-key matching preserves an identity across anchor changes
and UTC rollover. Splits preserve inherited acceptance times; merges
identify their surviving UUID. Unobserved live keys and untouched clocks
remain in the candidate.

The reply binds all changes to the caller's base, cutoff and delivery. The
publisher binds the typed observation to the exact digest and its execution
receipt. A conflict reads the winning base before overlaying saved worker
bytes and recomputes derived coverage within the remaining publication
budget. Replays, historical recovery and check-only runs cannot refresh a
UUID. The [`story-clusters` ledger](contracts/ledger-registry.md#cluster-observations)
holds the active slice and same-day lifecycle together.
There is no service state file, publication writer or accepted-state cache.

The API and the shared policy must return the same memberships for the same
inputs and recipe. Different encoders can produce different memberships;
this check does not assert better event matches.

## Retry cost and vector reuse

When another job moves `main`, the publisher may have to rebuild against
the new base. That can encode the same texts again even if nothing about
those articles changed. For example, if encoding and clustering take about
five minutes per rebuild, two attempts can use about ten minutes of the
[15-minute publication budget](publishing/committing.md#the-deadline-bounds-retries).
A third can run out of time before the push, so the previous digest stays
published.

Vector reuse is a follow-up, not current behavior. Compare one job and
conflict rebuild with and without bounded private reuse on the same runner
and input window. Reuse only vectors for identical encoder inputs and
the same pinned encoder and settings. Recompute membership, UUID changes
and the publication candidate from the winning base; never replay an old
cluster decision. Measure saved wall time against storage and invalidation
cost before adding persistence.

## Design rationale

The API and nightly draw share the membership scorer so their pair rules
do not drift. The encoder runs in a separate owned process so Assembly
does not load the inference stack, and the browser receives neither service
nor clustering vectors.
Council reuses the native task helpers and their existing runtime dependencies
instead of wrapping the HTTP service in a second Python request protocol.
This changes transport ownership, not the recipe hash, scoring or draw files.
Process identity probes run asynchronously within the configured force-exit
bound so lifecycle and cancellation handlers can run during ownership checks.
The native task is loaded only for a draw, leaving sparse judging and collection
installs independent of encoder source, dependencies and model assets.
An ordinary refused startup is filed once as failed preparation; successful
cleanup does not repeat it or prevent an independent judge from preparing.
Cancellation, ownership-integrity and cleanup failures remain fatal.

## See also

- [../reference/api-routing.md](../reference/api-routing.md) - exact dated operations.
- [publishing/autotune-content-similarity.md](publishing/autotune-content-similarity.md) - the guarded membership rule.
- [publishing/how-the-content-similarity-judge-follows-its-thresholds.md](publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - nightly draw and judge provenance.
- [text-encoder.md](text-encoder.md) - verified encoder assets and owned lifecycle.
