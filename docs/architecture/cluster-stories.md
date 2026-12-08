# How the local cluster API proposes event membership

**Last Updated**: 2026-12-08

How does a job compute event groups without giving the model ownership of
published state? The cluster service runs the guarded centroid policy and
the canonical nightly draw through the common Python host. It proposes
state; Assembly alone may accept it.

## Execution boundary

`config/cluster-stories/settings.json` selects a strict recipe beneath
`config/cluster-stories/presets/`. The initial recipe encodes the headline and
complete published summary as one input, with optional headline vectors, through the
[owned text encoder](text-encoder.md). It selects the encoder preset at
startup; requests cannot choose a destination, model, executable or file.
The cluster package installs no inference stack. Prepare the encoder's
verified artifacts and use its native task owner to start a cluster command.
The initial recipe is not a quality qualification or a release.

The TypeScript task owner starts the encoder and supplies a private binding
before the cluster caller starts its listener. The caller checks that the
binding matches its recipe and the encoder's live PID and identity. Cleanup
stops the cluster child before the encoder, including exceptional exits.
Both listeners bind loopback, reject browser origins and foreign hosts,
disable redirects and cache nothing. Typed CloudEvents carry only counts,
timings, refusal codes and trace relationships, never text, vectors, input
identities or leases. Encoder requests inherit the cluster operation's trace.

Requests contain a finite article window and one trusted UTC cutoff.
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
UUID. The ledger holds the active slice and same-day lifecycle together.
There is no service state file, publication writer or accepted-state cache.

Release qualification checks that the API returns the same memberships as the
shared policy for the same inputs and selected recipe. It also checks one
bounded window through the Assembly rebuild and Top Stories selection, with a
verified push to a disposable local origin. Reuse that evidence when the
relevant code, inputs and settings are unchanged. Different encoders can
produce different memberships; parity does not assert better event matches.

## Design rationale

The shared function is moved rather than reimplemented so the scheduled
policy, API and draw cannot drift into separate algorithms. A separate
process keeps inference and HTTP dependencies out of existing publishing
activation. FastAPI/Uvicorn supply native hosting, Pydantic supplies strict
validation, and the existing HTTP client supplies bounded transport; their
cost is the isolated service environment, not published browser bytes.

## See also

- [../reference/api-routing.md](../reference/api-routing.md) - exact dated operations.
- [publishing/autotune-content-similarity.md](publishing/autotune-content-similarity.md) - the guarded membership rule.
- [publishing/how-the-content-similarity-judge-follows-its-thresholds.md](publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - nightly draw and judge provenance.
- [text-encoder.md](text-encoder.md) - verified encoder assets and owned lifecycle.
