"""Who writes each ledger, and which commit label's job stages it.

Both facts used to be derived: walked out of the package's own source with
`ast`/`inspect` so a hand-written list could not drift from the code. The walk
cost grew with the package (MAINTAINER RULING 2026-10-03, "no read may grow with the
repository") and two of its tests ran to several seconds each on CI. A writer
joins this package in the same change that gives a ledger its first row
(CLAUDE.md Guardrail #3), so the fact is already known the day the code is
written; this module writes it down instead of re-deriving it on every test
run.

A row here is a fact about one `LedgerName`, so it is written once and covered
by `backend/tests/workflows/test_ledger_staging.py`. Nothing here is a persisted
payload: it ships inside this package and is replaced the day the code it
describes changes, so CLAUDE.md section 11's versioning does not apply to it -
that section is scoped to a file a later run reads back, and nothing writes
this one at runtime.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import Grain

from . import paths


@dataclass(frozen=True)
class LedgerStaging:
    """One ledger's writer, and the commit labels whose job must stage it.

    `writer` is read by a person: what fills the ledger, in prose, and why if
    there is nothing to follow in Python. `symbol` is the same fact read by
    `test_every_store_is_filled_by_a_writer_this_test_can_follow`, which
    resolves it with `importlib` - a renamed or deleted writer fails that test
    rather than going unchecked. `symbol` is `None` only where there is no
    single resolvable attribute to point at: a person's own run, a writer in
    another language, or a capability still ahead of its writer (Guardrail
    #3). The two fields can
    disagree in only one direction - `symbol` is `None` only when `writer`
    says there is nothing to follow - so a filled-in `symbol` always has a
    `writer` to match.

    `job_labels` is the subset of `{"plan", "work", "assemble"}` - the three
    `digest.yml` commit labels `_harness.COMMIT_STAGED_PATHS` covers - whose
    job must stage this ledger's path, checked by
    `test_every_store_is_staged_by_the_job_whose_stage_writes_it`. Empty means
    no `digest.yml` commit job writes it today: a council tenant resolved from
    config, a gardener task (its own workflow, not a commit label here), or a
    person's own run. `job_labels` and `symbol` are independent facts - a
    ledger can be written by resolvable Python and still carry no job label,
    because the module that calls it is reached only through a tenant or a
    gardener task rather than through a `digest.yml` job.
    """

    writer: str
    symbol: str | None
    job_labels: frozenset[str]


#: Every `LedgerName`, and the two facts above for each. Declared by hand
#: (Guardrail #3) rather than derived, so a ledger joins this table with its
#: contract and reader registration. A planned writer may follow in a later
#: phase, but the staging entry is never added silently after the ledger.
REGISTRY: Final[dict[LedgerName, LedgerStaging]] = {
    LedgerName.HARVEST_CORPUS_RUNS: LedgerStaging(
        writer=(
            "Digest publisher's independently verified optional corpus group; "
            "native preparation alone grants no mandatory ledger staging authority"
        ),
        symbol="utilities.prepare_corpus_publication.preparation",
        job_labels=frozenset(),
    ),
    LedgerName.VISUAL_DESIGN_ATTEMPTS: LedgerStaging(
        writer="idhazh.telemetry.visual_attempts.record, as each work item settles its visual",
        symbol="idhazh.telemetry.visual_attempts.record",
        job_labels=frozenset({"work"}),
    ),
    LedgerName.FEED_INGEST_PLAN_DISCOVERED_ARTICLES: LedgerStaging(
        writer=(
            "TypeScript services/feed-ingest-plan discovery writer through "
            "packages/ledger-file-writer; no Python producer symbol"
        ),
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.FEED_INGEST_PLAN_SELECTED_ARTICLES: LedgerStaging(
        writer=(
            "TypeScript services/feed-ingest-plan selected metadata writer through "
            "packages/ledger-file-writer; no Python producer symbol"
        ),
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.FEED_INGEST_PLAN_REJECTED_ARTICLES: LedgerStaging(
        writer=(
            "TypeScript services/feed-ingest-plan rejected metadata writer through "
            "packages/ledger-file-writer; no Python producer symbol"
        ),
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.FEED_INGEST_PLAN_FEED_HEALTH_STATE: LedgerStaging(
        writer=(
            "TypeScript services/feed-ingest-plan run/day health writer through "
            "packages/ledger-file-writer; no Python producer symbol"
        ),
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.FEED_INGEST_PLAN_PLAN_RUNS: LedgerStaging(
        writer=(
            "TypeScript services/feed-ingest-plan run result writer through "
            "packages/ledger-file-writer; no Python producer symbol"
        ),
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.RUN_SHARDS: LedgerStaging(
        writer="idhazh.telemetry.run_shards.record, after assemble writes run.json",
        symbol="idhazh.telemetry.run_shards.record",
        job_labels=frozenset({"assemble"}),
    ),
    LedgerName.STORY_GROUPING: LedgerStaging(
        writer="Retired; the historical rows are readable and the gardener still packs them",
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.STORY_CLUSTERS: LedgerStaging(
        writer="Digest publisher binds accepted cluster state to the exact Assembly digest",
        symbol="idhazh.telemetry.publish.story_clusters.record",
        # The publisher must verify the row as part of the digest, not as a generic raw write.
        job_labels=frozenset(),
    ),
    LedgerName.TOP_STORIES_SELECTED_TOP_STORIES: LedgerStaging(
        writer="Digest assembly publication, after Top stories selection of the candidate digest",
        symbol="idhazh.telemetry.publish.top_stories.record",
        job_labels=frozenset({"assemble"}),
    ),
    LedgerName.TOP_STORIES_SELECTION_RUNS: LedgerStaging(
        writer="Digest assembly publication, after Top stories selection of the candidate digest",
        symbol="idhazh.telemetry.publish.top_stories.record_selection_run",
        job_labels=frozenset({"assemble"}),
    ),
    LedgerName.SEEN: LedgerStaging(
        writer="idhazh.ledger.rows.append_seen, called by `python -m idhazh plan`",
        symbol="idhazh.ledger.rows.append_seen",
        job_labels=frozenset({"plan"}),
    ),
    LedgerName.FEED_HEALTH: LedgerStaging(
        writer=("idhazh.ledger.persist, called by idhazh.stages.plan.stage_plan and the canary"),
        symbol="idhazh.ledger.persist",
        job_labels=frozenset({"plan"}),
    ),
    LedgerName.ITEM_HEALTH: LedgerStaging(
        writer=(
            "idhazh.stages.record.stage_record, and idhazh.stages.assemble.stage_assemble "
            "over the day's catch-up, both through the ledger door"
        ),
        symbol="idhazh.stages.record.stage_record",
        job_labels=frozenset({"work", "assemble"}),
    ),
    LedgerName.HOST_FINGERPRINT: LedgerStaging(
        writer="TypeScript Host Fingerprints API writes the opening hardware capture",
        symbol=None,
        job_labels=frozenset({"plan", "work", "assemble"}),
    ),
    LedgerName.TASK_PERFORMANCE: LedgerStaging(
        writer="TypeScript Host Probes API; digest verifies named receipts for its raw day",
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.SUMMARY_QUALITY_EVALS: LedgerStaging(
        writer=(
            "idhazh.evals.writer.file_measurements, called by a work shard as each item "
            "settles and by assemble over the whole day afterwards"
        ),
        symbol="idhazh.evals.writer.file_measurements",
        job_labels=frozenset({"work", "assemble"}),
    ),
    LedgerName.ITEM_HEALTH_SUMMARY: LedgerStaging(
        writer=(
            "idhazh.gardener.tasks.telemetry_aggregate.run, the gardener's monthly "
            "roll-up, through the ledger door - its own workflow, not a `digest.yml` "
            "commit job"
        ),
        symbol="idhazh.gardener.tasks.telemetry_aggregate.run",
        job_labels=frozenset(),
    ),
    LedgerName.PUBLISHED: LedgerStaging(
        writer="idhazh.ledger.rows.append_published, called by `python -m idhazh assemble`",
        symbol="idhazh.ledger.rows.append_published",
        job_labels=frozenset({"assemble"}),
    ),
    LedgerName.FEED_RETIREMENTS: LedgerStaging(
        writer=(
            "idhazh.telemetry.source_health.file_retirements, called from both the plan "
            "stage's five `410 Gone` answers and the assemble stage's low-yield fold"
        ),
        symbol="idhazh.telemetry.source_health.file_retirements",
        job_labels=frozenset({"plan", "assemble"}),
    ),
    LedgerName.VISUAL_PRUNES: LedgerStaging(
        writer=(
            "idhazh.gardener.tasks.visual_prune.run, the gardener's own task - its own "
            "workflow, not a `digest.yml` commit job"
        ),
        symbol="idhazh.gardener.tasks.visual_prune.run",
        job_labels=frozenset(),
    ),
    LedgerName.COUNTERFACTUAL_SCORES: LedgerStaging(
        writer="idhazh.stages.plan.stage_plan, through the ledger door",
        symbol="idhazh.stages.plan.stage_plan",
        job_labels=frozenset({"plan"}),
    ),
    LedgerName.DIGEST_RUN_PLAN: LedgerStaging(
        writer="idhazh.stages.plan.stage_plan, through the ledger door",
        symbol="idhazh.stages.plan.stage_plan",
        job_labels=frozenset({"plan"}),
    ),
    LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS: LedgerStaging(
        writer=(
            "a person, running `backend/utilities/sample_sheet.py --harvest` to file the "
            "marks of one labelling through the ledger door. A person labels when they "
            "choose rather than when a day publishes, so no job writes it and no job "
            "stages it"
        ),
        symbol="utilities.sample_sheet.harvest",
        job_labels=frozenset(),
    ),
    LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS: LedgerStaging(
        writer=(
            "idhazh.stages.file_pair_verdicts.stage_file_pair_verdicts, through the ledger "
            "door, called from the council's tenant module in the job that saves the "
            "night's results - resolved from config at call time rather than dispatched "
            "from a `digest.yml` job"
        ),
        symbol="idhazh.stages.file_pair_verdicts.stage_file_pair_verdicts",
        job_labels=frozenset(),
    ),
    LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY: LedgerStaging(
        writer=(
            "idhazh.stages.review_thresholds.stage_review_thresholds, through the ledger "
            "door, called from the council's tenant module in the job that saves the "
            "night's results, after that night's pair verdicts are filed - resolved from "
            "config at call time rather than dispatched from a `digest.yml` job"
        ),
        symbol="idhazh.stages.review_thresholds.stage_review_thresholds",
        job_labels=frozenset(),
    ),
    LedgerName.MODEL_GUARDRAILS_CANARY_RUNS: LedgerStaging(
        writer=(
            "TypeScript services/model-guardrails API through packages/ledger-file-writer "
            "and packages/data-delivery; no Python producer symbol"
        ),
        symbol=None,
        job_labels=frozenset(),
    ),
    LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS: LedgerStaging(
        writer=(
            "idhazh.stages.judge_model_guardrails.stage_file_canary_verdicts, through the "
            "ledger door, called from the model-guardrails-judge council tenant in "
            "llm-council.yml"
        ),
        symbol="idhazh.stages.judge_model_guardrails.stage_file_canary_verdicts",
        job_labels=frozenset(),
    ),
    LedgerName.TRACES: LedgerStaging(
        writer=(
            "idhazh.stages.work.trace_sink opens a file sink on its own path helper "
            "for a work shard that has tracing enabled"
        ),
        symbol="idhazh.stages.work.trace_sink",
        job_labels=frozenset({"work"}),
    ),
    LedgerName.DAY_METRICS: LedgerStaging(
        writer=(
            "idhazh.telemetry.publish.day_metrics.write, one JSON record per published "
            "day, called by `python -m idhazh assemble`"
        ),
        symbol="idhazh.telemetry.publish.day_metrics.write",
        job_labels=frozenset({"assemble"}),
    ),
    LedgerName.DIGEST_FRAGMENTS: LedgerStaging(
        writer=(
            "idhazh.stages.assemble.stage_assemble, writing one JSON block per run of a "
            "date through the path idhazh.assemble.fragment_path names, called by "
            "`python -m idhazh assemble`"
        ),
        symbol="idhazh.assemble.fragment_path",
        job_labels=frozenset({"assemble"}),
    ),
    LedgerName.GARDENER: LedgerStaging(
        writer=(
            "idhazh.gardener.runner._record, the gardener's own ledger of its own "
            "shard - its own workflow, not a `digest.yml` commit job"
        ),
        symbol="idhazh.gardener.runner._record",
        job_labels=frozenset(),
    ),
    LedgerName.COUNCIL_RUN_RECORDS: LedgerStaging(
        writer="idhazh.council.session._collect, through the ledger door",
        symbol="idhazh.council.session._collect",
        job_labels=frozenset(),
    ),
    LedgerName.PAGES_PUBLICATIONS: LedgerStaging(
        writer=(
            "utilities.record_pages_publication.record_pages_publication, called by the "
            "final record job in pages.yml through the ledger door"
        ),
        symbol="utilities.record_pages_publication.record_pages_publication",
        job_labels=frozenset(),
    ),
    LedgerName.LIVE_TELEMETRY_RUNS: LedgerStaging(
        writer=(
            "utilities.record_live_telemetry_run.record_live_telemetry_run, called by "
            "live-telemetry.yml after publishing through the ledger door"
        ),
        symbol="utilities.record_live_telemetry_run.record_live_telemetry_run",
        job_labels=frozenset(),
    ),
}


def staged_path(ledger: LedgerName) -> str:
    """Where `ledger` sits under `state/`, relative and POSIX, for a parity check.

    Dispatches on the registry's own grain (`backend/idhazh/contracts/ledgers.py`),
    the same fact `backend/idhazh/ledger/paths.py` dispatches on, so the two
    cannot name two different addresses for one ledger. O(1): one dict lookup
    and one string join, never a read of `state/` itself.
    """
    held = paths.entry(ledger)
    if held.grain is Grain.RAW_AND_COMPACT:
        return paths.raw_root(Path(paths.STATE_DIRNAME), ledger).as_posix()
    return paths.tree_relpath(ledger)
