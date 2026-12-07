# How the local cluster API proposes event membership

**Last Updated**: 2026-12-07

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
The initial recipe is not a quality qualification or a release.

The job starts the encoder before the cluster listener. Both readiness
checks require the private lease, owned PID and pinned identity. Cleanup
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

## Configured sentence comparisons

Recipe version `2026-12-07` adds optional `sentences` settings and these
representation choices. The selected live recipe remains `headline-summary`;
no publishing consumer or default model changes.

- `headline-summary` encodes the complete saved headline and summary once.
- `plain-lead` encodes the headline plus the first original summary sentence.
- `event-sentence` requests `sentences` and `relations` from the existing
  spaCy `run-ner-spacy` operation. It encodes the headline plus the first
  original sentence with an alphabetic actor and action and the configured
  minimum word count. It never reconstructs an actor/action phrase: the
  source sentence retains negation, figures and all surrounding wording.
  A successful analysis with no qualifying event uses the plain lead and
  increments `plain_lead_fallbacks`.
- `sentence-mean` encodes the headline plus each original summary sentence
  and takes their unweighted arithmetic vector mean.
- `distinctive-sentence-mean` uses those same inputs and a USTORY-inspired
  weighted mean. Document frequency counts each term once per eligible
  article in this request's active corpus. A term's distinctive weight is
  the logarithm of the smoothed corpus size divided by its smoothed document
  frequency. The configured highest-weight terms in each summary contribute
  once per matching sentence, added to a positive base weight. Terms present
  in every article contribute no boost. This is a corpus-only comparison,
  not USTORY's topic discovery, state or membership assignment.

Eligibility is established before sentence analysis or corpus weighting.
Only eligible saved summaries contribute document frequencies. Cutoff and
publication clocks decide eligibility, never encoder text or sentence
weights; the recipe continues to require zero `time_weight`.

`sentences.analysis` reuses the validated loopback address, language and
deadline contract. `max_response_bytes` and `max_sentences_per_article`
bound native responses and per-article work; `min_event_words` governs event
qualification. `min_term_chars`, `max_distinctive_terms`,
`document_frequency_smoothing`, `sentence_base_weight` and
`distinctive_term_weight` govern corpus weighting. All have validated sane
defaults. The existing `max_article_chars`, `max_articles`, `max_pairs`,
`max_work_texts` and operation deadline remain additional bounds. A sentence
limit refuses the input rather than computing an incomplete mean.

Every returned sentence must be ordered, nonoverlapping, source-exact and
account for all non-whitespace summary text. Every actor, action, object,
time and place span must match its source slice and remain within its
declared sentence. Invalid spans refuse the operation with
`sentence_failure=INVALID_SPANS`; failed, incomplete or unavailable native
analysis uses `ANALYSIS_FAILED`. Neither is a plain-lead fallback.
`SENTENCE_LIMIT` identifies the configured sentence bound. These body-free
codes are on refused ClusterEvents; existing response refusal codes and
the dated route family remain unchanged.

One refused encoder sentence prevents that article's full representation;
its successful sibling forwards still count as actual work. Completed
articles require all sentence positions and, when requested, the title
position. A title skip retains the existing grouping fallback, but does
not count as a fully completed article. `RepresentedWindow.accounting`
exposes typed in-memory counts and summed native encoder `Work`.
Completed ClusterEvents expose the counts under `data.representation`,
including required and skipped sentence positions, successful text
positions, completed articles and plain-lead fallbacks, without article
IDs, text or vectors. Costs remain on native encoder CloudEvents; consumers
must not charge the in-memory aggregate again.

Old `2026-12-06` recipes read with default sentence settings and retain
their original recipe hash. A changed sentence arm or settings require
the new recipe date and changelog. Digest, Top stories and cluster
membership reply shapes do not change.

Sentence comparison environments install the service's optional
`representations` extra. It imports the existing native text-analysis
contracts rather than inventing a second relation schema. Its cost is the
isolated spaCy/tokenizer installation; there are no additional browser
bytes or new service. For isolated replay roots, copy the named
`config/text-analysis/settings.json`, install its selected language's
default model, and start the existing `python -m text_analysis --root`
process with a listener matching `sentences.analysis.base_url`. Analysis
requests propagate the cluster trace, disable environment proxies and
redirects, and read only a bounded response.

## One policy, unchanged scheduled consumers

`backend/idhazh/similarity/group_story_window.py` owns the moved pair vetoes
and guarded centroid. Stored int8 vectors remain the scheduled input;
the API supplies checked in-memory float vectors to the same arithmetic.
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
Sentence comparison remains in the real representation path so the same
native encoder positions, partial skips and recipe identity reach replay
and the cluster policy. Original-source sentence selection is deliberate:
an extracted actor/action phrase could hide the very negation or figure
that separates two events.

## See also

- [../reference/api-routing.md](../reference/api-routing.md) - exact dated operations.
- [publishing/autotune-content-similarity.md](publishing/autotune-content-similarity.md) - the guarded membership rule.
- [publishing/how-the-content-similarity-judge-follows-its-thresholds.md](publishing/how-the-content-similarity-judge-follows-its-thresholds.md) - nightly draw and judge provenance.
- [text-encoder.md](text-encoder.md) - verified encoder assets and owned lifecycle.
