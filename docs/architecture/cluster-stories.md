# How the local cluster API proposes event membership

**Last Updated**: 2026-12-08

How does a job compute event groups without giving the model ownership of
published state? One Bun listener runs the guarded centroid policy and
the canonical nightly draw. It proposes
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

The TypeScript task owner starts the encoder and supplies a private binding.
The cluster listener verifies the preset bytes, the encoder's leased health
and its declared batch bound before serving work. The caller checks the
cluster lease, direct child PID, normalized recipe hash and encoder identity.
Cleanup reaps that child before the encoder, including exceptional exits.
Both listeners bind loopback, reject browser origins and foreign hosts,
disable redirects and cache nothing. Typed CloudEvents carry only counts,
timings, refusal codes and trace relationships, never text, vectors, input
identities or leases. Encoder requests inherit the cluster operation's trace.

Council's Bun caller uses the native encoder task callback and calls the
draw route directly. Scheduled Digest assembly, publish and Recovery use the
same native listener through the Python HTTP client. The cluster's stdin only
signals parent lifetime. Article text crosses only in a validated request
body, not in arguments, URLs or logs. A failed operation or forced cleanup
stays an error. Assembly remains the sole publisher.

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

`services/cluster-stories/src/score-story-window.ts` supplies both routes
with the same admitted window, pair vetoes and float-vector cosine.
The membership operation adds the guarded centroid policy.
The small stored vectors still serve browser search, not published grouping.
Pair cosines are bounded at the mathematical endpoints before the draw,
so rounding cannot make identical vectors fail the response contract.
Full membership includes earlier placements before outlet deduplication
and capped reader links. Lead signals keep their existing meaning.

The draw operation deduplicates canonical pairs and returns only a histogram,
sampled pairs and their slice provenance. Bun's nightly preparation owns the native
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

The cluster resolver proposes deterministic UUIDv5 assignments,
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

The bounded parity gate compares both native responses with the Python
reference using the same pinned encoder. It checks membership, candidate
state, sampled pairs and the generated Council files. The normalized recipe
hash is unchanged so threshold history and drift still refer to the same
scorer. This gate does not assert better event matches.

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
The worker thread keeps the HTTP listener responsive during scoring without
adding another process or keeping state between requests. The native service
and encoder are loaded only for a draw, leaving sparse judging and collection
independent of their runtimes and model assets.
An ordinary refused startup is filed once as failed preparation; successful
cleanup does not repeat it or prevent an independent judge from preparing.
Cancellation, ownership-integrity and cleanup failures remain fatal.

## See also

- [../reference/api-routing.md](../reference/api-routing.md) - exact dated operations.
- [publishing/autotune-content-similarity.md](publishing/autotune-content-similarity.md) - the guarded membership rule.
- [publishing/how-the-content-similarity-judge-follows-its-thresholds.md](publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - nightly draw and judge provenance.
- [text-encoder.md](text-encoder.md) - verified encoder assets and owned lifecycle.
