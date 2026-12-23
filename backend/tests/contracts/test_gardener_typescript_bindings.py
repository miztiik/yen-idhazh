"""Do the Gardener's TypeScript contracts still answer exactly as the Pydantic models do?

Permanent for the three persisted shapes - the collection-prune row, the corpus-squash checkpoint and
the publication receipt, whose authority stays here. Temporary for the config, task declarations, plan
and event payloads, which lose their Python twin when the Python Gardener is deleted.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from collections.abc import Callable
from typing import Any, Final, cast

import pytest
from pydantic import BaseModel, TypeAdapter, ValidationError
from support.paths import CONTRACT_FIXTURES_DIR, REPO_ROOT, read_text

from idhazh.contracts import gardener_events
from idhazh.contracts.collection_prune import CollectionPruneRow, StopReason, stop_for
from idhazh.contracts.corpus_squash_checkpoint import CorpusSquashCheckpoint
from idhazh.contracts.gardener_fault import GardenerFault, RecoveryNote
from idhazh.contracts.gardener_plan import GardenerPlan
from idhazh.contracts.knobs.gardener import (
    DEFAULT_DAY_LOOKBACK_PERIODS,
    DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS,
    DEFAULT_MARK_LOOKBACK_DAYS,
    DEFAULT_MAX_DOWNLOADED_MB,
    DEFAULT_MAX_SHARD_MINUTES,
    DEFAULT_MONTH_LOOKBACK_PERIODS,
    GITHUB_RERUN_DAYS,
    JANUARY_DAYS,
    GardenerConfig,
    PrunableCollection,
    TaskKind,
    TaskLifecycleStatus,
    TaskPolicy,
)
from idhazh.contracts.ledger_fault import LedgerFault
from idhazh.contracts.publication_receipt import PublicationReceipt
from idhazh.contracts.shard_landing import ShardLanding
from idhazh.gardener import github_collections
from idhazh.ledger.arrow_schema import ColumnType, LogicalType
from idhazh.ledger.persist import file_columns

from .test_native_typescript_bindings import normalized_shape

pytestmark = pytest.mark.contract

#: A label, a payload, and whether both validators must accept it (None: only that they agree).
Case = tuple[str, dict[str, Any], bool | None]


def varied(base: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {**base, **changes}


def dropped(base: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {key: value for key, value in base.items() if key not in keys}


# --- the cases both validators answer ------------------------------------------------------------

CONFIG: Final[dict[str, Any]] = {
    "version": "2026-10-06", "task_names": ["seen", "traces"], "attempts": 6, "shards": 5,
    "first_ledger_year": "2026",
}
CONFIG_CASES: Final[list[Case]] = [
    ("baseline", CONFIG, True),
    ("no task named", varied(CONFIG, task_names=[]), True),
    ("a larger download budget", varied(CONFIG, max_downloaded_mb=64), True),
    ("a download budget of zero", varied(CONFIG, max_downloaded_mb=0), False),
    ("a longer GitHub request timeout", varied(CONFIG, github_request_timeout_seconds=45), True),
    ("a GitHub request timeout of one second", varied(CONFIG, github_request_timeout_seconds=1), True),
    ("a GitHub request timeout of zero", varied(CONFIG, github_request_timeout_seconds=0), False),
    ("a GitHub request timeout that is a word", varied(CONFIG, github_request_timeout_seconds="slow"), False),
    ("a GitHub request timeout that is fractional", varied(CONFIG, github_request_timeout_seconds=30.5), False),
    ("a longer shard time budget", varied(CONFIG, max_shard_minutes=30), True),
    ("a shard time budget of one minute", varied(CONFIG, max_shard_minutes=1), True),
    ("a shard time budget of zero", varied(CONFIG, max_shard_minutes=0), False),
    ("a shard time budget that is a word", varied(CONFIG, max_shard_minutes="long"), False),
    ("a shard time budget that is fractional", varied(CONFIG, max_shard_minutes=12.5), False),
    ("attempts equal to shards", varied(CONFIG, attempts=5), False),
    ("attempts below shards", varied(CONFIG, attempts=4), False),
    ("attempts of zero", varied(CONFIG, attempts=0, shards=1), False),
    ("shards of zero", varied(CONFIG, shards=0), False),
    ("a task named twice", varied(CONFIG, task_names=["seen", "seen"]), False),
    ("a name that starts with a digit", varied(CONFIG, task_names=["1seen"]), False),
    ("a name with a capital", varied(CONFIG, task_names=["Seen"]), False),
    ("a name that is not a slug", varied(CONFIG, task_names=["seen_two"]), False),
    ("a name that ends in a dash", varied(CONFIG, task_names=["seen-"]), False),
    ("an empty name", varied(CONFIG, task_names=[""]), False),
    ("a name of 64 characters", varied(CONFIG, task_names=["a" * 64]), True),
    ("a name of 65 characters", varied(CONFIG, task_names=["a" * 65]), False),
    ("no first ledger year", dropped(CONFIG, "first_ledger_year"), False),
    ("a two-digit year", varied(CONFIG, first_ledger_year="26"), False),
    ("a year that is a number", varied(CONFIG, first_ledger_year=2026), False),
    ("no version", dropped(CONFIG, "version"), False),
    ("a version that is not a day", varied(CONFIG, version="2026-10-6"), False),
    ("an unknown key", varied(CONFIG, spare=1), False),
]

RETENTION: Final[dict[str, Any]] = {
    "kind": "retention", "lifecycle_status": "active", "window": {"unit": "days", "value": 7},
    "dry_run": False, "max_deletes_per_run": 500, "owns": ["state/traces"],
}
COLLECTION: Final[dict[str, Any]] = {
    "kind": "collection", "lifecycle_status": "active", "window": {"unit": "days", "value": 30},
    "dry_run": True, "max_deletes_per_run": 50, "owns": [], "collection": "workflow-artifacts",
}
COMPACTION: Final[dict[str, Any]] = {
    "kind": "compaction", "lifecycle_status": "active", "window": {"unit": "forever"},
    "dry_run": False, "max_deletes_per_run": None,
    "owns": ["state/raw/gardener", "state/compact/gardener"], "ledger": "gardener",
    "daily_keep_days": 45, "monthly_window": {"unit": "months", "value": 14},
    "month_deletes_dry_run": False, "monthly_keep_days": None, "max_periods_per_run": 8,
    "max_raw_files_per_period": 2000, "compact_after_days": 1, "prune_refusal": None,
}
HISTORY: Final[dict[str, Any]] = {
    "kind": "history", "lifecycle_status": "active", "window": {"unit": "days", "value": 7},
    "dry_run": False, "max_deletes_per_run": None, "owns": ["corpus"], "every_days": 30,
    "push_attempts": 3, "push_retry_delay_seconds": 60,
}
PACKING: Final[dict[str, Any]] = {"monthly_window": {"unit": "forever"}, "monthly_keep_days": 77}
BASELINES: Final[dict[str, dict[str, Any]]] = {
    "retention": RETENTION, "collection": COLLECTION, "compaction": COMPACTION, "history": HISTORY,
}


def _reads_cases() -> list[Case]:
    cases: list[Case] = []
    for kind, base in (("retention", RETENTION), ("compaction", COMPACTION), ("history", HISTORY)):
        owned = base["owns"][0]
        for how, read in (
            ("equal", owned), ("inside", f"{owned}/2026"), ("around", owned.split("/")[0]),
        ):
            cases.append((f"{kind} reads a folder {how} its own", varied(base, reads=[read]), False))
    return cases


def _window_cases() -> list[Case]:
    windows: list[tuple[str, Any, bool]] = [
        ("zero days", {"unit": "days", "value": 0}, False),
        ("zero months", {"unit": "months", "value": 0}, False),
        ("a fractional day", {"unit": "days", "value": 1.5}, False),
        ("forever with a number", {"unit": "forever", "value": 3}, False),
        ("an unknown unit", {"unit": "weeks", "value": 1}, False),
        ("a window that is not an object", "7 days", False),
    ]
    cases: list[Case] = [
        (f"retention window of {name}", varied(RETENTION, window=window), accepted)
        for name, window, accepted in windows
    ]
    cases += [
        ("retention window of months", varied(RETENTION, window={"unit": "months", "value": 14}), True),
        ("retention window of forever", varied(RETENTION, window={"unit": "forever"}), True),
    ]
    for kind, base in (("history", HISTORY), ("collection", COLLECTION)):
        cases += [
            (f"{kind} window of months", varied(base, window={"unit": "months", "value": 14}), False),
            (f"{kind} window of forever", varied(base, window={"unit": "forever"}), False),
        ]
    cases.append(("compaction window of days", varied(COMPACTION, window={"unit": "days", "value": 9}), False))
    return cases


TASK_CASES: Final[list[Case]] = [
    *((f"{kind} baseline", base, True) for kind, base in BASELINES.items()),
    ("an unknown kind", varied(RETENTION, kind="traces"), False),
    ("no kind", dropped(RETENTION, "kind"), False),
    ("a key of another member", varied(RETENTION, every_days=30), False),
    ("a retired fold key", varied(RETENTION, fold={"dry_run": False}), False),
    ("the complement form of owning", varied(dropped(RETENTION, "owns"), owns_everything_else_under=["state"]), False),
    ("a compaction with its old switch name", varied(dropped(COMPACTION, "month_deletes_dry_run"), monthly_window_dry_run=False), False),
    ("a lifecycle status nobody declared", varied(RETENTION, lifecycle_status="stopped"), False),
    ("a ceiling of zero", varied(RETENTION, max_deletes_per_run=0), True),
    ("a negative ceiling", varied(RETENTION, max_deletes_per_run=-1), False),
    *_reads_cases(),
    ("a read that only shares letters with an owned folder", varied(RETENTION, reads=["state/traces-archive"]), True),
    ("a read of another task's folder", varied(RETENTION, reads=["state/seen"]), True),
    ("an owned folder that climbs out", varied(RETENTION, owns=["../x"]), False),
    ("an absolute owned folder", varied(RETENTION, owns=["/abs"]), False),
    ("a backslash owned folder", varied(RETENTION, owns=["a\\b"]), False),
    ("a doubled slash owned folder", varied(RETENTION, owns=["a//b"]), False),
    ("a drive-letter owned folder", varied(RETENTION, owns=["C:/x"]), False),
    ("an empty owned folder", varied(RETENTION, owns=[""]), False),
    ("an appended ledger that exists", varied(RETENTION, appends_to=["item-health-summary"]), True),
    ("an appended ledger that does not", varied(RETENTION, appends_to=["nowhere"]), False),
    *_window_cases(),
    ("a retention lookback of zero", varied(RETENTION, lookback=0), False),
    ("a retention lookback of 90", varied(RETENTION, lookback=90), True),
    ("a retention lookback left null", varied(RETENTION, lookback=None), True),
    ("a months retention with a lookback", varied(RETENTION, window={"unit": "months", "value": 14}, lookback=3), True),
    ("a forever retention with a lookback", varied(RETENTION, window={"unit": "forever"}, lookback=5), True),
    ("series named by slug", varied(RETENTION, series={"full-grain": {"unit": "months", "value": 14}}), True),
    ("series named by a phrase", varied(RETENTION, series={"Full Grain": {"unit": "forever"}}), False),
    ("no series at all", varied(RETENTION, series={}), True),
    ("a series with a bad window", varied(RETENTION, series={"a": {"unit": "days", "value": 0}}), False),
    ("a collection outside the vocabulary", varied(COLLECTION, collection="workflow-caches"), False),
    ("the other collection", varied(COLLECTION, collection="workflow-runs"), True),
    ("a mark lookback of zero", varied(COLLECTION, mark_lookback_days=0), False),
    ("a mark lookback of one", varied(COLLECTION, mark_lookback_days=1), True),
    ("a compaction with a ceiling", varied(COMPACTION, max_deletes_per_run=50), False),
    ("a month a re-run can reach", varied(COMPACTION, daily_keep_days=30), False),
    ("the first month a re-run cannot reach", varied(COMPACTION, daily_keep_days=31), True),
    ("packing years", varied(COMPACTION, **PACKING), True),
    ("packing years a day too soon", varied(COMPACTION, **{**PACKING, "monthly_keep_days": 76}), False),
    ("packing years beside a month window", varied(COMPACTION, monthly_keep_days=77), False),
    ("a zero wait to pack years", varied(COMPACTION, **{**PACKING, "monthly_keep_days": 0}), False),
    ("yearly expiry without year packing", varied(COMPACTION, yearly_keep_months=36), False),
    ("yearly expiry of zero months", varied(COMPACTION, **PACKING, yearly_keep_months=0), False),
    ("yearly expiry with year packing", varied(COMPACTION, **PACKING, yearly_keep_months=36), True),
    ("the prune switch with no wait", varied(COMPACTION, yearly_prune_enable=True), False),
    ("the prune switch with a wait", varied(COMPACTION, **PACKING, yearly_keep_months=36, yearly_prune_enable=True), True),
    ("a state root named twice", varied(COMPACTION, state_roots=["state/a", "state/a"]), False),
    ("two different state roots", varied(COMPACTION, state_roots=["state/a", "state/b"]), True),
    ("an empty prune refusal", varied(COMPACTION, prune_refusal=""), False),
    ("a prune refusal sentence", varied(COMPACTION, prune_refusal="Trial data is not a prune target."), True),
    ("an unregistered ledger", varied(COMPACTION, ledger="nowhere"), False),
    ("a compaction lookback of zero", varied(COMPACTION, lookback=0), False),
    ("a compaction lookback of one", varied(COMPACTION, lookback=1), True),
    ("a compaction lookback of 5", varied(COMPACTION, lookback=5), True),
    ("a compaction lookback left null", varied(COMPACTION, lookback=None), True),
    ("a compaction ceiling of periods of zero", varied(COMPACTION, max_periods_per_run=0), False),
    ("a compaction raw-file cap of zero", varied(COMPACTION, max_raw_files_per_period=0), False),
    ("a compaction that waits zero days", varied(COMPACTION, compact_after_days=0), False),
    ("no push attempts", varied(HISTORY, push_attempts=0), False),
    ("one push attempt", varied(HISTORY, push_attempts=1), True),
    ("a negative retry delay", varied(HISTORY, push_retry_delay_seconds=-1), False),
    ("no retry delay", varied(HISTORY, push_retry_delay_seconds=0), True),
    ("a history that never repeats", varied(HISTORY, every_days=0), False),
    *(
        (f"{kind} without {key}", dropped(base, key), False)
        for kind, base in BASELINES.items()
        for key in base
    ),
]

#: Every way a declaration can say what a pass looks back over: its kind, its window's unit, and whether
#: `lookback` is left out. The accepted task cases must reach each one, or "over every kind and window" is
#: a claim the table no longer backs.
LOOKBACK_READINGS: Final[frozenset[tuple[str, str, bool]]] = frozenset(
    [("retention", unit, left_out) for unit in ("days", "months", "forever") for left_out in (True, False)]
    + [("compaction", "forever", True), ("compaction", "forever", False)]
    + [("collection", "days", True), ("history", "days", True)]
)

PLAN: Final[dict[str, Any]] = {
    "any_active_task": True, "shard_count": 2,
    "shards": [{"index": 0, "task_names": ["seen"]}, {"index": 1, "task_names": ["traces"]}],
    "matrix": {"include": [{"shard": 0, "task_names": ["seen"]}, {"shard": 1, "task_names": ["traces"]}]},
}
EMPTY_PLAN: Final[dict[str, Any]] = {"any_active_task": False, "shard_count": 0, "shards": [], "matrix": {"include": []}}


def _plan_with(shards: list[dict[str, Any]], legs: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return varied(PLAN, shard_count=len(shards), shards=shards, matrix={"include": legs if legs is not None else [
        {"shard": shard["index"], "task_names": shard["task_names"]} for shard in shards
    ]})


PLAN_CASES: Final[list[Case]] = [
    ("baseline", PLAN, True),
    ("an empty wake", EMPTY_PLAN, True),
    ("an empty wake that says a task is active", varied(EMPTY_PLAN, any_active_task=True), False),
    ("a shard count that is wrong", varied(PLAN, shard_count=3), False),
    ("no active task beside shards", varied(PLAN, any_active_task=False), False),
    ("a gap in the shard numbers", _plan_with([
        {"index": 0, "task_names": ["seen"]}, {"index": 2, "task_names": ["traces"]},
    ]), False),
    ("shards out of order", _plan_with([
        {"index": 1, "task_names": ["traces"]}, {"index": 0, "task_names": ["seen"]},
    ]), False),
    ("a matrix with a leg missing", varied(PLAN, matrix={"include": [{"shard": 0, "task_names": ["seen"]}]}), False),
    ("a leg for the wrong shard", varied(PLAN, matrix={"include": [
        {"shard": 1, "task_names": ["seen"]}, {"shard": 0, "task_names": ["traces"]},
    ]}), False),
    ("a leg naming other tasks", varied(PLAN, matrix={"include": [
        {"shard": 0, "task_names": ["seen"]}, {"shard": 1, "task_names": ["seen"]},
    ]}), False),
    ("a leg naming more tasks", varied(PLAN, matrix={"include": [
        {"shard": 0, "task_names": ["seen", "traces"]}, {"shard": 1, "task_names": ["traces"]},
    ]}), False),
    ("a task in two shards", _plan_with([
        {"index": 0, "task_names": ["seen"]}, {"index": 1, "task_names": ["seen"]},
    ]), False),
    ("a shard with no task", _plan_with([{"index": 0, "task_names": []}]), False),
    ("a leg with its tasks out of order", _plan_with(
        [{"index": 0, "task_names": ["traces", "seen"]}]), False),
    ("a leg with its tasks in order", _plan_with([{"index": 0, "task_names": ["seen", "traces"]}]), True),
    ("a negative shard index", _plan_with([{"index": -1, "task_names": ["seen"]}]), False),
    ("a task name that is not a slug", _plan_with([{"index": 0, "task_names": ["Seen"]}]), False),
    ("an unknown key beside the plan", varied(PLAN, history_allowed=True), False),
    ("an unknown key in a shard", _plan_with([{"index": 0, "task_names": ["seen"], "spare": 1}]), False),
]


def _sample(name: str) -> dict[str, Any]:
    return cast(
        dict[str, Any],
        json.loads(read_text(CONTRACT_FIXTURES_DIR / "collection-prune-row" / f"{name}.json")),
    )


ROW: Final = _sample("ceiling-reached")
FOLDING: Final = varied(ROW, fold_dry_run=False, folded_days=6, folded_files=770, folded_months=0)
ROW_SAMPLES: Final = (
    "a-compaction-that-recovered-three-periods", "a-dry-walk-that-counted-past-its-ceiling",
    "a-live-fold-beside-a-dry-window", "a-live-walk-past-a-member-github-kept",
    "a-pass-github-did-not-answer", "ceiling-reached", "exhausted-dry-run",
)
ROW_CASES: Final[list[Case]] = [
    *((f"committed sample {name}", _sample(name), True) for name in ROW_SAMPLES),
    ("a fold with all its cells", FOLDING, True),
    ("a job that runs no task", varied(ROW, job="work"), False),
    ("more selected than the listing yielded", varied(ROW, selected=215), False),
    ("more deleted than the window held", varied(ROW, deleted=52, max_deletes_per_run=None), False),
    ("more deleted than the ceiling", varied(ROW, deleted=51, max_deletes_per_run=50), False),
    ("a survey that still counts what it would take", varied(ROW, max_deletes_per_run=0, deleted=1), True),
    ("no ceiling at all", varied(ROW, max_deletes_per_run=None, deleted=51), True),
    ("an exhausted pass with a resume point", varied(ROW, stopped_because="exhausted"), False),
    ("an exhausted pass with none", varied(ROW, stopped_because="exhausted", resume_from=None), True),
    ("a ceiling pass with no resume point", varied(ROW, resume_from=None), False),
    ("a failed pass with a resume point", varied(ROW, stopped_because="failed"), True),
    ("a failed pass with none", varied(ROW, stopped_because="failed", resume_from=None), True),
    ("a fault beside a ceiling", varied(ROW, fault="raised"), False),
    ("a deferred pass with no cause", varied(ROW, stopped_because="deferred"), False),
    ("a window that ends before it starts", varied(ROW, since="2026-08-29", until="2026-08-28"), False),
    ("a one-day window", varied(ROW, since="2026-08-28", until="2026-08-28"), True),
    ("a mark on the day the pass ran", varied(ROW, handled_through="2026-09-27"), False),
    ("a mark the day before", varied(ROW, handled_through="2026-09-26"), True),
    ("a malformed mark", varied(ROW, handled_through="2026-8-25"), False),
    ("a fold missing a cell", varied(FOLDING, folded_days=None), False),
    ("a month count beside no fold", varied(ROW, folded_months=0), False),
    ("a fold with fewer files than days", varied(FOLDING, folded_files=5, folded_months=2), False),
    ("a fold with one file a day", varied(FOLDING, folded_files=6), True),
    ("a fold of one month", varied(FOLDING, folded_months=1, folded_files=7), True),
    ("an attempt of zero", varied(ROW, attempt=0), False),
    ("a negative cone weight", varied(ROW, cone_bytes=-1), False),
    ("an old stamp", varied(ROW, version="2026-09-27"), True),
    ("an old stamp with a time", varied(ROW, version="2026-10-03T18:00"), True),
    ("a stamp that is no stamp", varied(ROW, version="last tuesday"), False),
    ("no stamp", dropped(ROW, "version"), True),
    ("an instant with an offset", varied(ROW, work_ended_at="2026-09-27T00:47:12+00:00"), False),
    ("an instant with milliseconds", varied(ROW, work_ended_at="2026-09-27T00:47:12.500Z"), False),
    ("a fault word nobody declared", varied(ROW, fault="interrupted"), False),
    ("a note nobody declared", varied(ROW, recovered=[{"note": "skipped", "subject": "2026-09-20"}]), False),
    ("a subject that is a path out", varied(ROW, recovered=[{"note": "set-aside", "subject": "../config"}]), False),
    ("a subject that is a member id", varied(ROW, recovered=[{"note": "not-deletable", "subject": "947258"}]), True),
    # The pattern spells a member id and admits dot segments and a doubled slash. Neither contract refuses
    # them: what stops such an id being deleted is the take engine (services/gardener/src/read-member-id.ts),
    # where text becomes a deletion target, and a subject or a resume point is printed and never read back as a
    # path or an address. Both validators admit them together; a side that starts to refuse one is a
    # persisted-contract change that carries a row stamp, not a tightening.
    *(
        case
        for spelling in ("a/../b", "a/./b", "a//b")
        for case in (
            (f"a subject spelled {spelling}", varied(ROW, recovered=[{"note": "not-deletable", "subject": spelling}]), True),
            (f"a ceiling stop that resumes at {spelling}", varied(ROW, resume_from=spelling), True),
        )
    ),
    ("a recovery with an extra key", varied(ROW, recovered=[{"note": "set-aside", "subject": "2026-09-20", "pid": 1}]), False),
    ("a resume point that is text", varied(ROW, resume_from="see /etc passwd"), False),
    ("an unknown key", varied(ROW, extra=1), False),
    *(
        (f"a row without {key}", dropped(ROW, key), None)
        for key in ROW
    ),
]
for _fault in GardenerFault:
    _stop = stop_for(_fault).value
    _other = "failed" if _stop == "deferred" else "deferred"
    ROW_CASES.append((f"fault {_fault.value} with its stop", varied(ROW, stopped_because=_stop, fault=_fault.value), True))
    ROW_CASES.append((f"fault {_fault.value} with the other stop", varied(ROW, stopped_because=_other, fault=_fault.value), False))

CHECKPOINT_CASES: Final[list[Case]] = [
    ("a first run", {}, True),
    ("a last run", {"last_run": "2026-12-06"}, True),
    ("a null last run", {"last_run": None}, True),
    ("a leap day", {"last_run": "2024-02-29"}, True),
    ("the first day of the calendar", {"last_run": "0001-01-01"}, True),
    ("a day that does not exist", {"last_run": "2026-02-29"}, False),
    ("a thirteenth month", {"last_run": "2026-13-01"}, False),
    ("a day zero", {"last_run": "2026-01-00"}, False),
    ("year zero", {"last_run": "0000-01-01"}, False),
    ("a day with a single digit", {"last_run": "2026-12-6"}, False),
    ("an instant, not a day", {"last_run": "2026-12-06T00:00:00Z"}, False),
    ("an older stamp", {"version": "2026-12-01", "last_run": None}, True),
    ("a stamp that is no stamp", {"version": "someday"}, False),
    ("an unknown key", {"last_run": "2026-12-06", "cadence": 30}, False),
]

RECEIPT: Final = cast(
    dict[str, Any],
    json.loads(read_text(CONTRACT_FIXTURES_DIR / "publication-receipt" / "completed.json")),
)
RECEIPT_CASES: Final[list[Case]] = [
    ("the committed receipt", RECEIPT, True),
    ("the committed receipt of a council writer", cast(dict[str, Any], json.loads(
        read_text(CONTRACT_FIXTURES_DIR / "publication-receipt" / "completed-writes.json"))), True),
    ("no writes", dropped(RECEIPT, "writes"), True),
    ("a path that climbs out", varied(RECEIPT, writes={"../x": "a" * 64}), False),
    ("an absolute path", varied(RECEIPT, writes={"/abs": "a" * 64}), False),
    ("a backslash path", varied(RECEIPT, writes={"a\\b": "a" * 64}), False),
    ("a digest one short", varied(RECEIPT, writes={"state/x": "a" * 63}), False),
    ("an upper-case digest", varied(RECEIPT, writes={"state/x": "A" * 64}), False),
    ("no identity", dropped(RECEIPT, "identity"), False),
    ("an identity with a short commit", varied(RECEIPT, identity=varied(RECEIPT["identity"], git_sha="short")), False),
    ("an unknown key", varied(RECEIPT, extra=True), False),
]


def _wrong_values(value: Any) -> list[Any]:
    """A wrong type for the value's own kind. Lax coercions Pydantic accepts and Zod refuses on purpose
    (a numeric string for a number, 0 or 1 for a flag) are never produced, so a disagreement is real."""
    if isinstance(value, bool):
        return [None, "x", [], {}, 2]
    if isinstance(value, int):
        return [None, "x", 1.5, -1, 0, [], {}]
    if isinstance(value, str):
        return [None, 5, "", "Bad Value", "x y", [], {}]
    if isinstance(value, list):
        return [None, "x", {}, [None], [5], [[]]]
    if isinstance(value, dict):
        return [None, "x", [], {}]
    return [5, "x", [], {}]


def _sweep(label: str, base: dict[str, Any], *, required_by_typescript: frozenset[str] = frozenset()) -> list[Case]:
    """Each key of a payload left out, wrongly typed in turn, and one unknown key added.

    A key Pydantic defaults and the TypeScript copy requires is not left out here: the declared stricter
    checks have their own test.
    """
    cases: list[Case] = [(f"{label}: unknown key", varied(base, zzz=1), None)]
    for key, value in base.items():
        if key not in required_by_typescript:
            cases.append((f"{label}: without {key}", dropped(base, key), None))
        cases.extend((f"{label}: {key} as {wrong!r}", varied(base, **{key: wrong}), None) for wrong in _wrong_values(value))
    return cases


def _event_models() -> dict[str, type[BaseModel]]:
    return {
        name: held for name, held in vars(gardener_events).items()
        if isinstance(held, type) and issubclass(held, BaseModel) and held.__module__ == gardener_events.__name__
    }


PERIODS: Final[dict[str, Any]] = {
    "days_packed": ["2026-09-20"], "days_retaken": [], "months_closed": [], "years_packed": [],
    "years_expired": [], "months_dropped": [], "raw_days_dropped": [], "empty_periods": [],
    "lost_days": [], "set_aside_paths": [], "daily_mark": "2026-09-20", "monthly_mark": None,
    "yearly_mark": None,
}
STEP: Final[dict[str, Any]] = {
    "start": "mark", "first": "2026-08", "last": "2026-08", "stopped_because": None, "resume_from": None,
}
FINISHED: Final[dict[str, Any]] = {
    "task": "compact-gardener", "outcome": "done", "dry_run": False, "seen": 3, "selected": 3,
    "collection": None, "taken": [], "written": ["state/compact/gardener/daily/2026/09/20.parquet"],
    "bytes_freed": 0, "stopped_because": "exhausted", "resume_from": None, "handled_through": None,
    "fault": None, "error": None, "where": None, "recovered": [{"note": "set-aside", "subject": "2026-09-22"}],
    "next": "nothing is left for this wake", "pages_read": None, "duration_ms": 12, "periods": PERIODS,
}
CHOSEN: Final[dict[str, Any]] = {
    "ledger": "gardener", "daily_mark": "2026-09-20", "monthly_mark": "2026-07", "yearly_mark": None,
    "newest_eligible_day": "2026-10-06", "newest_closable_month": "2026-08", "keep_line": None,
    "newest_packable_year": None, "cap": 8, "operator_range": None, "month_deletes_dry_run": False,
    "drops": None, "years": None, "months": STEP,
    "days": {"start": "mark", "first": "2026-09-21", "last": "2026-10-06", "stopped_because": None, "resume_from": None},
    "rerun_span": None,
}
PUBLISHED: Final[dict[str, Any]] = {
    "shard": 0, "run_id": "2026-10-08-18012345678", "attempt": 1, "tasks": ["old-days"], "failed_tasks": [],
    "landing": "landed", "stopped_because": None, "push_try": 1, "push_tries": 6,
    "record": "state/raw/gardener/2026/10/08/0b6f8a52.parquet", "stale_paths": [], "downloaded_bytes": None,
    "over_budget": False, "max_downloaded_mb": 128, "exit_code": 0, "means": "every task ran and the commit landed",
    "error": None, "where": None,
}
EVENT_BASELINES: Final[dict[str, dict[str, Any]]] = {
    "TaskPlanned": {
        "task": "old-days", "kind": "retention", "shard": 0, "run_id": "2026-10-07-1", "attempt": 1,
        "today": "2026-10-07", "operator_range": None, "declared": {"dry_run": True, "max_deletes_per_run": None},
        "absent": [],
    },
    "PeriodsChosen": CHOSEN,
    "TaskFinished": FINISHED,
    "ShardPublished": PUBLISHED,
    "WindowChosen": {
        "collection": "workflow-runs", "since": None, "until": "2026-08-28", "ceiling": 50, "dry_run": True,
        "mark": "2026-08-24",
    },
    "MemberOutOfOrder": {"collection": "workflow-runs", "day": "2026-08-20", "after": "2026-08-24"},
    "PageOutOfOrder": {"collection": "workflow-runs", "page": 2},
    "PageCountChanged": {"collection": "workflow-runs", "page": 2, "counted": 140, "expected": 150},
    "ListEndMissing": {"collection": "workflow-runs", "page": 3, "first_count": 214},
    "ExpiredYearsChosen": {"ledger": "gardener", "years": ["2023", "2024"]},
    "PeriodRefused": {
        "ledger": "gardener", "step": "pack-days", "period": "2026-09-21", "fault": "packed-file-unreadable",
        "ledger_fault": "file-missing", "error": None, "where": None,
    },
    "DownloadOverBudget": {
        "ledger": "gardener", "resume_from": "2026-08", "needed_bytes": 900, "room_bytes": 100,
        "max_downloaded_mb": 128, "stopped_because": "ceiling",
    },
    "LedgerFaultMet": {"ledger": "gardener", "step": "drop-months", "period": "2026-02", "ledger_fault": "file-missing"},
    "RawFileSkipped": {"path": "state/raw/gardener/notes.txt"},
}


def _event(name: str, data: dict[str, Any]) -> dict[str, Any]:
    return {"name": name, "data": data}


def _event_cases() -> list[Case]:
    """Each event's Python fields, then the two models that ride inside another event, swept the same way."""
    cases: list[Case] = []
    for name, base in EVENT_BASELINES.items():
        cases.append((f"{name}: baseline", _event(name, base), True))
        cases.extend((label, _event(name, payload), None) for label, payload, _ in _sweep(name, base))
    cases.extend(
        (label, _event("TaskFinished", varied(FINISHED, periods=payload)), None)
        for label, payload, _ in _sweep("a compaction's periods", PERIODS)
    )
    cases.extend(
        (label, _event("PeriodsChosen", varied(CHOSEN, months=payload)), None)
        for label, payload, _ in _sweep("a step's choice", STEP)
    )
    return cases


def _validate_event(payload: dict[str, Any]) -> BaseModel:
    return _event_models()[payload["name"]].model_validate(payload["data"])


CASES: Final[dict[str, list[Case]]] = {
    "config": [*CONFIG_CASES, *_sweep("config", CONFIG)],
    "task": [*TASK_CASES, *(case for kind, base in BASELINES.items() for case in _sweep(kind, base))],
    "plan": [*PLAN_CASES, *_sweep("plan", PLAN)],
    "row": [*ROW_CASES, *_sweep("row", ROW), *_sweep("folding row", FOLDING)],
    "checkpoint": [*CHECKPOINT_CASES, *_sweep("checkpoint", {"version": "2026-12-06", "last_run": "2026-12-06"})],
    "receipt": [*RECEIPT_CASES, *_sweep("receipt", RECEIPT, required_by_typescript=frozenset({"version"}))],
    "event": _event_cases(),
}

TASK_POLICY: Final[TypeAdapter[Any]] = TypeAdapter(TaskPolicy)
VALIDATORS: Final[dict[str, Callable[[Any], Any]]] = {
    "config": GardenerConfig.model_validate,
    "task": TASK_POLICY.validate_python,
    "plan": GardenerPlan.model_validate,
    "row": CollectionPruneRow.model_validate,
    "checkpoint": CorpusSquashCheckpoint.model_validate,
    "receipt": PublicationReceipt.model_validate,
    "event": _validate_event,
}


def python_answer(family: str, payload: dict[str, Any]) -> tuple[bool, Any]:
    """Whether Pydantic accepts the payload, and the JSON it keeps."""
    try:
        kept = VALIDATORS[family](payload)
    except ValidationError:
        return False, None
    return True, cast(BaseModel, kept).model_dump(mode="json")


@pytest.fixture(scope="module")
def typescript() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the Gardener contract binding gate"
    completed = subprocess.run(
        [bun, "run", "test/gardener-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps({family: [payload for _, payload, _ in cases] for family, cases in CASES.items()}),
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=180,
    )
    return cast(dict[str, Any], json.loads(completed.stdout))


@pytest.mark.parametrize("family", list(CASES))
def test_both_validators_give_every_case_one_answer(typescript: dict[str, Any], family: str) -> None:
    """Same accept or refuse, and the same JSON kept with every default filled in.

    A task also looks back over the same number of earlier periods on both sides: Pydantic derives it
    as `lookback_periods` and the TypeScript contract answers it with `lookbackPeriodsOf`.
    """
    results = typescript["results"][family]
    assert len(results) == len(CASES[family])
    disagreements: list[str] = []
    readings: set[tuple[str, str, bool]] = set()
    for (label, payload, expected), result in zip(CASES[family], results, strict=True):
        accepted, kept = python_answer(family, payload)
        if accepted != result["accepted"] or (expected is not None and accepted is not expected):
            disagreements.append(f"{label}: python {accepted}, typescript {result['accepted']}")
        elif accepted and kept != result["value"]:
            disagreements.append(f"{label}: kept {kept} against {result['value']}")
        elif accepted and family == "task":
            readings.add((payload["kind"], payload["window"]["unit"], payload.get("lookback") is None))
            native = TASK_POLICY.validate_python(payload).lookback_periods
            if native != result["lookback_periods"]:
                disagreements.append(f"{label}: looks back {native} periods, typescript {result['lookback_periods']}")
    assert not disagreements, "\n".join(disagreements)
    if family == "task":
        assert LOOKBACK_READINGS <= readings, sorted(LOOKBACK_READINGS - readings)


def test_the_checks_the_typescript_copies_make_stricter_are_the_ones_declared() -> None:
    """A receipt is read only at the commit that wrote it, so no other stamp and no missing one reads."""
    stricter: list[tuple[str, dict[str, Any]]] = [
        ("an older stamp", varied(RECEIPT, version="2026-10-08")),
        ("no stamp", dropped(RECEIPT, "version")),
    ]
    fresh = subprocess.run(
        [shutil.which("bun") or "bun", "run", "test/gardener-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps({"receipt": [payload for _, payload in stricter]}),
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=120,
    )
    for (label, payload), result in zip(stricter, json.loads(fresh.stdout)["results"]["receipt"], strict=True):
        assert python_answer("receipt", payload)[0] is True, label
        assert result["accepted"] is False, label


def _slash_unescaped(node: Any) -> Any:
    """Zod spells `/` in a pattern's source as `\\/`; both spellings match the same text."""
    if isinstance(node, dict):
        return {
            key: value.replace("\\/", "/") if key == "pattern" and isinstance(value, str)
            else _slash_unescaped(value)
            for key, value in node.items()
        }
    if isinstance(node, list):
        return [_slash_unescaped(item) for item in node]
    return node


def test_the_collection_prune_row_names_the_same_columns_and_changelog(
    typescript: dict[str, Any],
) -> None:
    native = CollectionPruneRow.json_schema()
    copied = typescript["schemas"]["CollectionPruneRow"]
    # Pydantic leaves a default_factory out of the schema; Zod writes the concrete value.
    native["properties"]["recovered"]["default"] = []
    assert normalized_shape(copied, copied) == normalized_shape(native, native)
    assert list(copied["properties"]) == list(native["properties"])
    assert typescript["versions"]["row"] == copied["version"] == native["version"]
    assert copied["changelog"] == native["changelog"]
    assert copied["properties"]["version"]["default"] == native["properties"]["version"]["default"]


def test_the_checkpoint_names_the_same_fields_reading_rule_and_changelog(
    typescript: dict[str, Any],
) -> None:
    native = CorpusSquashCheckpoint.json_schema()
    copied = typescript["schemas"]["CorpusSquashCheckpoint"]
    assert normalized_shape(copied, copied) == normalized_shape(native, native)
    assert list(copied["properties"]) == list(native["properties"])
    assert typescript["versions"]["checkpoint"] == copied["version"] == native["version"]
    assert copied["changelog"] == native["changelog"]
    assert copied["readCompatibility"] == native["readCompatibility"]


def test_the_receipt_names_the_same_fields_and_changelog(typescript: dict[str, Any]) -> None:
    native = PublicationReceipt.json_schema()
    copied = _slash_unescaped(typescript["schemas"]["PublicationReceipt"])
    # The receipt reads only its current stamp, so Zod pins it where Pydantic defaults it.
    assert copied["properties"]["version"]["const"] == native["properties"]["version"]["default"]
    assert typescript["versions"]["receipt"] == copied["version"] == native["version"]
    assert copied["changelog"] == native["changelog"]
    native["properties"]["writes"]["default"] = {}
    for schema in (copied, native):
        del schema["properties"]["version"]
        schema["required"] = [name for name in schema.get("required", []) if name != "version"]
    assert list(copied["properties"]) == [*native["properties"]]
    assert normalized_shape(copied, copied) == normalized_shape(native, native)


def _words(vocabulary: type[Any]) -> list[str]:
    return [member.value for member in vocabulary]


def test_every_closed_word_list_is_the_same_on_both_sides(typescript: dict[str, Any]) -> None:
    words = typescript["vocabularies"]
    assert words == {
        "GardenerFault": _words(GardenerFault), "RecoveryNote": _words(RecoveryNote),
        "StopReason": _words(StopReason), "ShardLanding": _words(ShardLanding),
        "ShardStop": _words(gardener_events.ShardStop), "TaskOutcome": _words(gardener_events.TaskOutcome),
        "CompactionStep": _words(gardener_events.CompactionStep),
        "StartReason": _words(gardener_events.StartReason), "LedgerFault": _words(LedgerFault),
        "TaskKind": _words(TaskKind), "TaskLifecycleStatus": _words(TaskLifecycleStatus),
        "PrunableCollection": _words(PrunableCollection),
    }
    assert typescript["stopFor"] == {fault.value: stop_for(fault).value for fault in GardenerFault}
    assert typescript["constants"] == {
        "DEFAULT_MAX_DOWNLOADED_MB": DEFAULT_MAX_DOWNLOADED_MB, "GITHUB_RERUN_DAYS": GITHUB_RERUN_DAYS,
        "JANUARY_DAYS": JANUARY_DAYS, "DEFAULT_MARK_LOOKBACK_DAYS": DEFAULT_MARK_LOOKBACK_DAYS,
        "DEFAULT_DAY_LOOKBACK_PERIODS": DEFAULT_DAY_LOOKBACK_PERIODS,
        "DEFAULT_MONTH_LOOKBACK_PERIODS": DEFAULT_MONTH_LOOKBACK_PERIODS,
        "DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS": DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS,
        "DEFAULT_MAX_SHARD_MINUTES": DEFAULT_MAX_SHARD_MINUTES,
    }
    # The Python collection driver does not read the knob, so only this holds its own literal to the default.
    assert github_collections.REQUEST_TIMEOUT_SECONDS == DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS


def _snake(name: str) -> str:
    return re.sub(r"(?<!^)([A-Z])", r"_\1", name).lower()


def test_each_python_event_has_one_gardener_type_and_the_fields_its_model_declares(
    typescript: dict[str, Any],
) -> None:
    """The log level moves to `severity`; `PeriodsTaken` and `StepChoice` ride inside other events.

    A TypeScript event may carry a field its Python line never had, and may say what Python printed as
    plain text, but only one the binding script names; an added field is never one the Python model declares.
    """
    carried_inside_another_event = {"StepChoice", "PeriodsTaken"}
    dropped_with_the_text_logger = {"LoggedText"}
    models = _event_models()
    events = set(models) - carried_inside_another_event - dropped_with_the_text_logger
    typescript_only = typescript["events"]["typescriptOnly"]
    typescript_only_events = set(typescript["events"]["typescriptOnlyEvents"])
    assert not typescript_only_events & set(models)
    assert set(typescript["events"]["types"]) == events | typescript_only_events
    assert set(typescript_only) <= events
    for name in typescript["events"]["types"]:
        assert typescript["events"]["types"][name] == f"gardener_{_snake(name)}", name
    for name in events:
        extra = typescript_only.get(name, [])
        declared = typescript["events"]["fields"][name]
        assert not set(extra) & set(models[name].model_fields), name
        assert set(extra) <= set(declared), name
        assert [field for field in declared if field not in extra] == ["severity", *models[name].model_fields], name
    for name in carried_inside_another_event:
        assert typescript["events"]["nested"][name] == list(models[name].model_fields), name


# --- the physical shape the ledger writer gives the row --------------------------------------------

_COLUMNS_SCRIPT: Final = """
import { CollectionPruneRowSchema } from "@idhazh/common-contracts";
import { appendIdentityColumns, describeObjectSchema } from "./src/row-schema.ts";

console.log(JSON.stringify(appendIdentityColumns(describeObjectSchema(CollectionPruneRowSchema).fields)));
"""


def _python_shape(kind: ColumnType | LogicalType, nullable: bool) -> Any:
    if isinstance(kind, ColumnType):
        return ("scalar", kind.value, nullable)
    if kind.kind == "scalar":
        return ("scalar", kind.scalar, nullable)
    if kind.kind == "list":
        assert kind.item_type is not None
        return ("list", _python_shape(kind.item_type, kind.item_type.nullable), kind.item_nullable, nullable)
    return ("struct", tuple((field.name, _python_shape(field.type, field.nullable)) for field in kind.fields), nullable)


def _typescript_shape(kind: dict[str, Any]) -> Any:
    if kind["kind"] == "scalar":
        return ("scalar", kind["scalar"], kind["nullable"])
    if kind["kind"] == "list":
        return ("list", _typescript_shape(kind["itemType"]), kind["itemNullable"], kind["nullable"])
    return (
        "struct",
        tuple((field["name"], _typescript_shape(field["type"])) for field in kind["fields"]),
        kind["nullable"],
    )


def test_the_row_is_written_to_the_same_physical_columns_as_python_writes() -> None:
    """Counts become int64, the one list of structs stays a list of structs, and the order is kept."""
    completed = subprocess.run(
        [shutil.which("bun") or "bun", "--no-install", "--eval", _COLUMNS_SCRIPT],
        cwd=REPO_ROOT / "packages" / "ledger-file-writer",
        text=True, encoding="utf-8", capture_output=True, check=True, timeout=120,
    )
    written = [
        (column["name"], column["nullable"], _typescript_shape(column["type"]))
        for column in json.loads(completed.stdout)
    ]
    native = [
        (column.name, column.nullable, _python_shape(column.type, column.nullable))
        for column in file_columns(CollectionPruneRow)
    ]
    assert written == native
