# How the local cluster API proposes event membership

**Last Updated**: 2026-12-08

How can a job compute complete event groups without accepting their identities
or changing publication? The cluster service runs the existing guarded
centroid policy and canonical nightly draw through the common Python host.
It proposes state; Assembly alone may accept it.

## Execution boundary

`config/cluster-stories/settings.json` selects a strict recipe beneath
`config/cluster-stories/presets/`. The initial recipe encodes headline plus
saved summary, with optional parallel headline vectors, through the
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

## One policy, unchanged scheduled consumers

`backend/idhazh/similarity/group_story_window.py` owns the moved pair vetoes
and guarded centroid. Stored int8 vectors remain the scheduled input;
the API supplies checked in-memory float vectors to the same arithmetic.
Pair cosines are bounded at the mathematical endpoints before the draw,
so rounding cannot make identical vectors fail the response contract.
Full membership includes earlier placements before outlet deduplication
and capped reader links. Lead signals keep their existing meaning.

`backend/idhazh/similarity/draw_story_window.py` owns canonical-pair
deduplication, histogram and selection. The scheduled pair stage and local
API both call it. The API returns only sampled pairs and their slice
provenance. Callers supply the verified lower threshold and compatible
feedback intervals; the recipe supplies the upper floor and draw settings.
Council judges prepared pairs and does not draw or assign membership.

Digest, the TypeScript Top stories payload, leads, watchlist, browser search
and original observation ledgers remain unchanged. The local API is not
called by publishing or scheduled workflows before coordinated activation.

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

The reply binds all changes to the caller's base, cutoff and delivery.
There is no service state file, publication writer or accepted-state cache.
Landing, conflict regeneration, retained evidence reads and lifecycle
settlement belong to Assembly's later release integration.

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
