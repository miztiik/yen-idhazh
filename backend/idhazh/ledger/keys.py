"""What makes two rows of one ledger the same record, and which contract reads one.

A key is a fact about a ledger, so it is written once and read by every pass that
settles one: the compaction, and the reader that settles a ledger's rows when a
caller asks for them. A second copy of a key is how two readers start
disagreeing about what one file holds.

One table pairs a key with the contract that reads a row: the ledgers the door
in `ledger/persist.py` files under `state/raw/` and `state/compact/`. A judge's
ledgers sit in a second part of the table, whose contracts are imported on
first use, for the reason beside `_JUDGE_DOOR_SHAPES`.

Native judge declarations supply their own settle keys through the fixed bridge.
The per-ledger route is separate from the planner family's maintenance route.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Final, NamedTuple

from idhazh.contracts.base import Contract, LedgerContract
from idhazh.contracts.collection_prune import CollectionPruneRow
from idhazh.contracts.council_run_record import CouncilRunRecord
from idhazh.contracts.counterfactual_score import CounterfactualScoreRow
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.feed_health import FeedHealthRow, supersedes
from idhazh.contracts.feed_retirement import FeedRetirementRow
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.host_fingerprint import HostFingerprintRow, HostHardwareRow
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.item_health_summary import ItemHealthSummaryRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_telemetry_run import LiveTelemetryRunRow
from idhazh.contracts.pages_publication import PagesPublicationRow
from idhazh.contracts.run_shards import RunShards
from idhazh.contracts.seen import PublishedRow, SeenRow
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.contracts.story_grouping_row import StoryGroupingRow
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.contracts.visual_prune import VisualPruneRow
from idhazh.contracts.visual_telemetry import VisualAttemptRow
from idhazh.ledger.judge_contract import JudgeLedgerDeclaration, describe_ledger
from idhazh.ledger.paths import is_judge_ledger

type DoorContract = type[LedgerContract] | JudgeLedgerDeclaration

#: The column the door files a dated row under, read out of the row's own cells.
#: Named once here because a second spelling of it would file a row under a day
#: nobody can find it in.
DATE_CELL: Final = "date"


#: What makes two feed-health rows the same record. One feed, read once, in one
#: run. The ledger always meant that - `docs/architecture/sources/health.md`
#: opens on it - but nothing enforced it, so a second attempt at a run wrote a
#: second verdict for every feed and `discover.resting` counted one failure
#: twice.
#:
#: This is the one key here whose repeated rows can disagree, so it is the one
#: that cannot settle by keeping whichever row arrived first. `FEED_HEALTH_RULE`
#: is how it settles.
FEED_HEALTH_KEY: Final = ("run_id", "feed_id")


#: What makes two item-health rows the same record. One row per planned item per
#: run, which is what the ledger has always meant - written down here because two
#: stages now write it. The shard's record stage files rows when the shard finishes, and
#: assemble writes the whole day's census afterwards, so both see the same item
#: under the same run and the second one has nothing new to say.
ITEM_HEALTH_KEY: Final = ("date", "run_id", "item_id")


#: What makes two item-health summary rows the same record. One folded month
#: keeps one total for one UTC day and one pipeline stage.
ITEM_HEALTH_SUMMARY_KEY: Final = ("date", "stage")


#: Kept for job-only readers. Generic host records are keyed by host_record_key.
HOST_FINGERPRINT_KEY: Final = ("date", "run_id", "job", "shard")


def host_record_key(row: HostFingerprintRow | HostHardwareRow) -> tuple[str, ...]:
    """Keep generic task identity separate from the legacy job namespace."""
    if row.pipeline_name is not None and row.task_name is not None:
        return (row.date, row.run_id, row.pipeline_name, row.task_name, str(row.shard))
    if row.job is None or row.pipeline_name is not None or row.task_name is not None:
        raise ValueError("host row has incomplete task identity")
    return (row.date, row.run_id, str(row.job), str(row.shard))


#: What makes two cleanup rows the same record. One cleanup pass per run, so a
#: second row under one run id is a second attempt at one execution rather than
#: a second cleanup. Both attempts walked the same tree and would report the
#: same counts, so the first row wins and there is nothing for a preference rule
#: to choose between.
VISUAL_PRUNE_KEY: Final = ("date", "run_id")


#: What makes two counterfactual rows the same record. One run scores one
#: address on one desk once, so a second row under the same four cells is a
#: second attempt at one execution rather than a second answer. Both attempts
#: score the same candidates against the same committed weights and produce the
#: same pair of numbers, so the first row wins and there is nothing for a
#: preference rule to choose between. `vertical` is in the key because a desk is
#: planned on its own: the same address on two desks is two scores, and dropping
#: one of them as a repeat would lose a fact.
COUNTERFACTUAL_SCORE_KEY: Final = ("date", "run_id", "vertical", "url_key")


#: What makes two hand marks the same record: one pair of addresses, in the
#: order the mark names them. The day is not in the key, because a pair a person
#: marks again is the same pair with a newer mark, and a key that held the day
#: would count it twice. `HOLDOUT_PAIR_RULE` decides which of two marks stays.
#:
#: The shape these two cells name is `idhazh.contracts.similarity_holdout_pair`,
#: and the door table below imports it only when its ledger is asked about, for
#: the reason beside `_JUDGE_DOOR_SHAPES`.
HOLDOUT_PAIR_KEY: Final = ("left_url", "right_url")


#: What makes two pair-verdict rows the same record: one pair, put to the judge by
#: one part of one council run. `run_id` is in the key because two runs of one
#: night judge the same pair twice and both readings are facts worth keeping, and
#: `work_part_index` follows it because a row about one part of the split is keyed
#: on its part, so two parts of one run never settle into one record.
#:
#: The shape these cells name is `idhazh.contracts.story_similarity_pair_verdict`,
#: and the door table below imports it only when its ledger is asked about, for
#: the reason beside `_JUDGE_DOOR_SHAPES`.
STORY_SIMILARITY_PAIR_VERDICT_KEY: Final = ("date", "run_id", "work_part_index", "pair_key")


#: What makes two threshold-history rows the same record. One run reads both
#: thresholds for one date once, so a second row under those two cells is a second
#: attempt at one execution rather than a second answer. Both attempts read the
#: same pair verdicts and reach the same numbers, so the first row wins and there
#: is nothing for a preference rule to choose between.
#:
#: The shape these cells name is
#: `idhazh.contracts.story_similarity_threshold_history_row`, and the door table
#: below imports it only when its ledger is asked about, for the reason beside
#: `_JUDGE_DOOR_SHAPES`.
STORY_SIMILARITY_THRESHOLD_HISTORY_KEY: Final = ("date", "run_id")

#: One canary run per canary ID per digest execution on a UTC day.
MODEL_GUARDRAILS_CANARY_RUN_KEY: Final = ("date", "run_id", "canary_id")

#: One council verdict per canary ID per source canary run on a UTC day.
MODEL_GUARDRAILS_CANARY_VERDICT_KEY: Final = ("date", "canary_run_id", "canary_id")


#: What makes two retirement rows the same record. The address and nothing else:
#: a retirement is permanent for one endpoint key, so a second row for it says
#: nothing the first did not. `feed_id` is deliberately absent - renaming a feed
#: in curated config must not make its dead address eligible again, and editing
#: that feed's URL already produces a different key.
FEED_RETIREMENT_KEY: Final = ("endpoint_key",)


#: What makes two gardener rows the same record. One task, one wake, one row: in
#: one run a task runs in exactly one job and one shard, so neither cell is in
#: the key - with them, a shard split that ran one task twice would keep both
#: rows. A re-run's first attempt is already gone by then, through its work unit.
COLLECTION_PRUNE_KEY: Final = ("date", "run_id", "task")


# What makes two rows of one council step the same record. A once-a-date step
# has an empty part index; a repeated attempt at the same key is settled by the
# door's writer identity, which keeps the highest attempt.
COUNCIL_RUN_RECORD_KEY: Final = (
    "date",
    "run_id",
    "judge_id",
    "evaluation_step",
    "work_part_index",
)


#: One Pages publication record per workflow run attempt on its recorded UTC day.
PAGES_PUBLICATIONS_KEY: Final = ("date", "workflow_run_id", "workflow_run_attempt")

#: One Live telemetry snapshot record per workflow run attempt on its execution UTC day.
LIVE_TELEMETRY_RUNS_KEY: Final = ("date", "workflow_run_id", "workflow_run_attempt")

STORY_GROUPING_KEY: Final = ("date",)

#: One cluster observation per accepted intraday revision of a UTC digest day.
STORY_CLUSTERS_KEY: Final = ("date", "observation_revision")

#: One selected Top story per slot per assemble run, preserving front-page
#: evolution across runs and preventing ghost positions when a later run
#: selects fewer leads.
SELECTED_TOP_STORIES_KEY: Final = ("date", "run_id", "position")

#: One Top stories selection run summary per assemble run, including zero-lead
#: and legacy-fallback runs.
TOP_STORIES_SELECTION_RUNS_KEY: Final = ("date", "run_id")

# Planning settlement retains each run/attempt before applying these row keys.
# Dispatch identity stays inside content rather than copying persisted fields.
#: What makes two eval rows the same measurement. The address says which article,
#: the digest says which words came out, and the scorer version says which
#: instrument read them. Change any one and the row is a new measurement worth
#: keeping. `item_id` is deliberately absent: it is a slot on a page, not an
#: identity. It carries no date either, so a read of named days keeps one row
#: per measurement each day, and a read of the whole ledger keeps the first row
#: across every day.
OBSERVATION_KEY: Final = ("url_key", "output_digest", "scorer_version")


#: What makes two first-sight rows the same record. One address, first seen by
#: one run. The Python plan stage filed an address once, in the run that first
#: saw it, so a second row holding both cells is that sighting written twice,
#: cell for cell. The first row wins, and there is nothing for a preference to
#: choose between.
SEEN_KEY: Final = ("url_key", "first_seen_run")


#: What makes two published rows the same record. One address, run on one digest
#: day as one item. A second row holding all three cells is that item filed
#: again, cell for cell, so the first row wins and there is nothing for a
#: preference to choose between.
PUBLISHED_KEY: Final = ("url_key", "published_on", "item_id")


#: Which of two rows holding one key survives the settlement. `True` means the
#: later row replaces the one already kept. A key with no rule keeps the first
#: row it saw, which is what most ledgers want: there a repeat is the same
#: attempt written twice and the two rows agree.
Preference = Callable[[dict[str, str], dict[str, str]], bool]


def _feed_health_rule(later: dict[str, str], kept: dict[str, str]) -> bool:
    """`contracts.feed_health.supersedes`, over the two lines as they were read.

    Parsed here rather than compared cell by cell so the rule is written once,
    in the contract that owns what a feed result means. A row that no longer
    parses keeps whatever is already on record - the same choice `load_health_history`
    makes, and for the same reason: this ledger is diagnostic, and refusing
    would cost a run the whole read or compaction this pass was called from.
    """
    try:
        return supersedes(FeedHealthRow.from_csv_row(later), FeedHealthRow.from_csv_row(kept))
    except (KeyError, ValueError):
        return False


def _item_health_rule(later: dict[str, str], kept: dict[str, str]) -> bool:
    """A row that names the machine which ran the item beats one that does not.

    `ITEM_HEALTH_KEY` carries no machine cell, and two jobs write a row for the
    same item: a work shard when it finishes, and assemble over the whole day
    afterwards. For an item a shard sealed a record for the two rows agree cell
    for cell (`telemetry.census_row` prefers the sealed row on both sides), so
    this decides nothing. For an item no shard sealed one, the shard's rebuild
    carries `machine_job` and `machine_shard` - the one moment either is known -
    and assemble's rebuild leaves both empty, because it runs once for the whole
    day on a machine that read none of the items.

    Until 2026-09-18 that was settled by arrival order: the work job committed
    first and the append kept the first row for a key. A reader that sorts files
    by name puts `assemble` before `work`, so the order would have silently
    reversed. The preference says out loud what the order used to decide.

    It beats attempt order too. A later attempt that reached no item leaves
    `machine_job` empty, and a row carrying the machine is better evidence than
    a row that does not, whichever run wrote it.
    """
    return bool(later.get("machine_job")) and not kept.get("machine_job")


def _holdout_pair_rule(later: dict[str, str], kept: dict[str, str]) -> bool:
    """The newer mark wins: a later `marked_on`, or the same day filed later.

    A person marks a pair again to correct the first mark, so the mark taken last
    is the one that stands. A later row with the same `marked_on` is the same
    day's harvest run again, and it wins for the same reason. Both cells are
    `YYYY-MM-DD` UTC days, so text order is day order.
    """
    return later.get("marked_on", "") >= kept.get("marked_on", "")


#: The keys whose repeats can disagree, and how each one picks a winner.
FEED_HEALTH_RULE: Final[Preference] = _feed_health_rule


ITEM_HEALTH_RULE: Final[Preference] = _item_health_rule


HOLDOUT_PAIR_RULE: Final[Preference] = _holdout_pair_rule


def _story_grouping_rule(later: dict[str, str], kept: dict[str, str]) -> bool:
    """Keep the newest accepted observation, not the newest workflow attempt."""
    incoming, existing = int(later["observation_revision"]), int(kept["observation_revision"])
    if incoming == existing and later != kept:
        raise ValueError(
            f"story-grouping {later['date']} has conflicting observations at revision {incoming}"
        )
    return incoming > existing


_PREFERENCES: Final[dict[tuple[str, ...], Preference]] = {
    FEED_HEALTH_KEY: FEED_HEALTH_RULE,
    ITEM_HEALTH_KEY: ITEM_HEALTH_RULE,
    HOLDOUT_PAIR_KEY: HOLDOUT_PAIR_RULE,
    STORY_GROUPING_KEY: _story_grouping_rule,
}


def preference_for(key: tuple[str, ...]) -> Preference | None:
    """How two rows holding one key settle, where the key declares it.

    One vocabulary for the question, not two: the compaction reads this table and
    so does the reader that settles a ledger's rows, so a key whose repeats can
    disagree gives the same answer whichever pass reaches it first.
    """
    return _PREFERENCES.get(key)


class _DoorShape(NamedTuple):
    """One door ledger's answer to "what settles two of its rows, and who reads one"."""

    key: tuple[str, ...]
    model: type[LedgerContract]


#: What settles two rows of each ledger the door files under the two roots, and
#: the contract that reads one. The compaction settles a period by it and the
#: reader in `ledger/ledger_files.py` settles a whole ledger by it, so the two
#: cannot disagree about which row of a key survives. A new door ledger gets its
#: row here in the change that registers it.
_DOOR_SHAPES: Final[dict[LedgerName, _DoorShape]] = {
    LedgerName.VISUAL_DESIGN_ATTEMPTS: _DoorShape(
        ("date", "run_id", "item_id", "visual_id"), VisualAttemptRow
    ),
    LedgerName.GARDENER: _DoorShape(COLLECTION_PRUNE_KEY, CollectionPruneRow),
    LedgerName.VISUAL_PRUNES: _DoorShape(VISUAL_PRUNE_KEY, VisualPruneRow),
    LedgerName.FEED_RETIREMENTS: _DoorShape(FEED_RETIREMENT_KEY, FeedRetirementRow),
    LedgerName.ITEM_HEALTH: _DoorShape(ITEM_HEALTH_KEY, ItemHealthRow),
    LedgerName.ITEM_HEALTH_SUMMARY: _DoorShape(ITEM_HEALTH_SUMMARY_KEY, ItemHealthSummaryRow),
    LedgerName.SUMMARY_QUALITY_EVALS: _DoorShape(OBSERVATION_KEY, EvalRow),
    LedgerName.HOST_FINGERPRINT: _DoorShape(HOST_FINGERPRINT_KEY, HostFingerprintRow),
    LedgerName.TASK_PERFORMANCE: _DoorShape(
        ("date", "run_id", "pipeline_name", "task_name", "shard"), TaskPerformanceRow
    ),
    LedgerName.HARVEST_CORPUS_RUNS: _DoorShape(
        ("date", "run_id", "attempt"), HarvestCorpusRun
    ),
    LedgerName.COUNTERFACTUAL_SCORES: _DoorShape(COUNTERFACTUAL_SCORE_KEY, CounterfactualScoreRow),
    LedgerName.FEED_HEALTH: _DoorShape(FEED_HEALTH_KEY, FeedHealthRow),
    LedgerName.SEEN: _DoorShape(SEEN_KEY, SeenRow),
    LedgerName.PUBLISHED: _DoorShape(PUBLISHED_KEY, PublishedRow),
    LedgerName.RUN_SHARDS: _DoorShape(("date", "run_id"), RunShards),
    LedgerName.COUNCIL_RUN_RECORDS: _DoorShape(
        COUNCIL_RUN_RECORD_KEY, CouncilRunRecord
    ),
    LedgerName.PAGES_PUBLICATIONS: _DoorShape(
        PAGES_PUBLICATIONS_KEY, PagesPublicationRow
    ),
    LedgerName.LIVE_TELEMETRY_RUNS: _DoorShape(
        LIVE_TELEMETRY_RUNS_KEY, LiveTelemetryRunRow
    ),
    LedgerName.STORY_GROUPING: _DoorShape(STORY_GROUPING_KEY, StoryGroupingRow),
    LedgerName.STORY_CLUSTERS: _DoorShape(STORY_CLUSTERS_KEY, StoryClustersRow),
    LedgerName.TOP_STORIES_SELECTED_TOP_STORIES: _DoorShape(
        SELECTED_TOP_STORIES_KEY, SelectedTopStoryRow
    ),
    LedgerName.TOP_STORIES_SELECTION_RUNS: _DoorShape(
        TOP_STORIES_SELECTION_RUNS_KEY, SelectionRunRow
    ),
}


def _similarity_holdout_pair() -> type[Contract]:
    """The hand mark's row contract, imported when its ledger is first asked about."""
    from idhazh.contracts.similarity_holdout_pair import SimilarityHoldoutPair

    return SimilarityHoldoutPair


def _story_similarity_pair_verdict() -> type[Contract]:
    """The pair verdict's row contract, imported when its ledger is first asked about."""
    from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict

    return StorySimilarityPairVerdict


def _story_similarity_threshold_history_row() -> type[Contract]:
    """The night's threshold row contract, imported when its ledger is first asked about."""
    from idhazh.contracts.story_similarity_threshold_history_row import (
        StorySimilarityThresholdHistoryRow,
    )

    return StorySimilarityThresholdHistoryRow


def _model_guardrails_canary_run_row() -> type[Contract]:
    """The canary run row contract, imported when its ledger is first asked about."""
    from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow

    return CanaryRunRow


def _model_guardrails_canary_verdict_row() -> type[Contract]:
    """The canary verdict row contract, imported when its ledger is first asked about."""
    from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow

    return CanaryVerdictRow


#: The door ledgers a judge writes, each with its key and the function that
#: imports the contract one of its rows is read by. The rest of the door table
#: imports its contracts as this module loads. A judge's waits for the first
#: question about its ledger, because the council imports this module for its
#: own row types, and the maintainer ruled on 2026-09-21 that no further judge
#: contract may join a council verb's imports: a judge deleted from the tree has
#: to leave every council verb running.
_JUDGE_DOOR_SHAPES: Final[
    dict[LedgerName, tuple[tuple[str, ...], Callable[[], type[Contract]]]]
] = {
    LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS: (
        HOLDOUT_PAIR_KEY,
        _similarity_holdout_pair,
    ),
    LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS: (
        STORY_SIMILARITY_PAIR_VERDICT_KEY,
        _story_similarity_pair_verdict,
    ),
    LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY: (
        STORY_SIMILARITY_THRESHOLD_HISTORY_KEY,
        _story_similarity_threshold_history_row,
    ),
    LedgerName.MODEL_GUARDRAILS_CANARY_RUNS: (
        MODEL_GUARDRAILS_CANARY_RUN_KEY,
        _model_guardrails_canary_run_row,
    ),
    LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS: (
        MODEL_GUARDRAILS_CANARY_VERDICT_KEY,
        _model_guardrails_canary_verdict_row,
    ),
}


def door_table_ledgers() -> frozenset[LedgerName]:
    """Every ledger the door table holds a key and a row contract for."""
    return frozenset(_DOOR_SHAPES) | frozenset(_JUDGE_DOOR_SHAPES)


def _door_shape(ledger: LedgerName) -> _DoorShape:
    """This ledger's row of the door table, or a refusal naming it."""
    held = _DOOR_SHAPES.get(ledger)
    if held is None and ledger in _JUDGE_DOOR_SHAPES:
        key, contract = _JUDGE_DOOR_SHAPES[ledger]
        held = _DoorShape(key, contract())
    if held is None:
        raise ValueError(
            f"{ledger.value} has no key and no row contract in the door table in "
            "idhazh/ledger/keys.py, so nothing can settle or read its files"
        )
    return held


def door_contract(ledger: LedgerName) -> DoorContract:
    """The contract one row of this door ledger is read by."""
    if is_judge_ledger(ledger):
        return describe_ledger(ledger)
    return _door_shape(ledger).model


def door_key(ledger: LedgerName) -> tuple[str, ...]:
    """What makes two rows of this door ledger the same record."""
    if is_judge_ledger(ledger):
        return describe_ledger(ledger).settle_key
    return _door_shape(ledger).key
