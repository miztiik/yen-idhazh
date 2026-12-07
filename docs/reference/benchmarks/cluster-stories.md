# What the frozen cluster comparison proves

**Last Updated**: 2026-12-07

Compare exact-event membership and owned work on fixed saved summaries without
changing any published recipe. The replay producer is
`backend/utilities/replay_story_clusters.py`; its named sources, hashes, limits,
repeat count and quality targets are in `config/cluster-stories/replay.json`.
The service boundaries remain [cluster-stories](../../architecture/cluster-stories.md).

## Inputs and labels

The configured source commit freezes the UTC editions of 2026-12-03,
2026-12-04 and 2026-12-05. Each digest is validated against its native contract
and checked against its configured byte hash. No archive walk, current-day
substitution, article fetch or historical backfill supplies missing inputs.
The cutoff is each edition's last UTC instant; all representations use the
same eligibility window. Placement identities include their UTC edition, so
repeated placements do not collide in the service request.

The packet producer permutes the entire named roster before assigning aliases.
Its artifact contains original edition/item pointers and text hashes, not
article text, model scores or predicted groups. A person reads the named frozen
digest offline and assigns one exact-event ID per alias, including singletons.
Labels carry the source commit and roster hash, declare
`independent-blinded-human`, cover every alias exactly, and divide events into
disjoint calibration and held-out sets. Earlier model judgments are not accepted
as human evidence. The declaration alone cannot verify independence; the
operator must verify the label collection process before interpreting quality.

## Run the bounded comparison

From the repository root, with the service's frozen CPython 3.12 environment
and `backend` on `PYTHONPATH`:

```text
python -m utilities.replay_story_clusters packet --output backend/var/cluster-evidence
python -m utilities.replay_story_clusters compare --output backend/var/cluster-evidence --assets backend/var/cluster-evidence-assets --run-id 2026-12-07-1
```

`--labels` optionally supplies the independently completed packet. Prepare the
configured contender's exact assets with the existing
`services/text-encoder/scripts/prepare_artifacts.py` first. An unavailable
artifact, unsupported frozen runtime or wrong hash is a failed prerequisite,
never permission to use another model. Download failure is reported without
raw addresses or authentication details.

The read-only `cluster-stories-evidence.yml` runs the actual frozen service
environment on `ubuntu-latest`, starts the existing Machine API listener and
retains private receipts. It has no write permission, publisher, commit, push,
deployment or production-workflow dispatch. Local success cannot establish
Linux runner throughput or resource collection.

The measured command binds its execution to the checked-out revision, not the
pull request event's synthetic merge commit. Opening capture uses the existing
native writer factory so its runner job matches the listener's admitted job.
A failed comparison also inspects the pinned contender's real offline
constructor without article inputs. Its body-free startup artifact records
the exception class and an import module or required native backend when
available, never raw diagnostics.
Replay opts into the native analysis entry point's `--exit-on-stdin` lifetime:
closing its owned pipe requests graceful shutdown. Ordinary analysis launches
keep their existing lifetime.

## Comparisons and accounting

The stored baseline uses the original stored vectors and the moved guarded
centroid policy, retaining full membership before display caps. Its historical
full-vector inference cost is unknown, not zero. The full-text control and
contender run on the fixed roster, with refusals visible. Their actual native
successes establish the intersection that fits both models; the matched arm
then re-encodes identical complete inputs without truncation.

The shortened arms compare plain lead, the first validated actor/action event
sentence, unweighted sentence means and corpus-distinctiveness-weighted means.
Sentence evidence comes only from the existing spaCy API's original spans.
The headline accompanies sentence inputs. No qualifying event is a counted
lead fallback; service failure is not a fallback. Sentence pooling requires
every required vector, and incomplete articles remain visible.

Repeated requests charge their real forwards and successful nonpadding tokens
again, but distinct completed articles are counted once within each arm.
Duplicate copies of one native event do not add work. Every request has a fresh
trace propagated through the cluster and encoder API; its body-free native work
events supply tokens, forward count and inference seconds.

Host Probes watches the already-owned ready encoder and cluster PIDs with their
Linux start ticks. Profiles are explicitly stopped before either child exits.
Task Performance retains the original verified Parquet and receipt, linked to
the run, attempt, task and opening hardware capture. Only the encoder task
carries model counters; the cluster task cannot charge those forwards again.
The first request is cold and includes measured startup; repeated requests
reuse the same owned processes and are warm.

Pair precision and recall use final complete memberships, not candidate scores
or capped outlet links. They are reported separately for same-day and cross-day
pairs on calibration and held-out events. Skipped positive pairs remain false
negatives on the fixed eligible roster. Precision without an assigned pair and
recall without a positive label remain unavailable, not perfect scores.

Compare tokens per inference second and completed articles per wall minute only
between matched inputs on the same recorded host and startup conditions.
Neither a faster control nor a successful API call proves event quality.
The configured targets are explicit thresholds, not measured results.

## Design rationale

Evidence is deliberately private and body-free. Frozen source pointers let a
human label original text without uploading another copy. Fresh local processes,
typed native replies and verified receipts make coverage and costs observable
without a parallel clustering algorithm or production publication.

Absent independent human labels, pinned contender startup or requisite runner
receipts leaves the comparison unqualified. The useful packet and completed
readings still remain available, with the exact missing prerequisite recorded.
No recipe is activated and no plan row is marked complete by this tool.
