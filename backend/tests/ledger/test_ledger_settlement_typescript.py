"""Does the TypeScript settlement keep the rows Python's `settle_rows` keeps, and declare the keys Python's door table holds?

`settle_rows` is the one settlement every Python reader calls. The TypeScript Gardener settles the
same files by the declarations in `packages/ledger-file-writer/src/declare-ledger-settlement.ts`. This test settles
the same in-memory rows both ways, one ledger for each kind of settlement, and holds the two to the same rows in the
same order, the same cells named as dropped, and a refusal for the same sets. It also holds every declared key and
`dateless` flag to the door table, and the host guard's field names to Python's constants.

Python readers and the TypeScript Gardener settle the same committed files, so the two must keep agreeing.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final

import pytest
from support.paths import REPO_ROOT

from idhazh import ledger
from idhazh.contracts.feed_health import FeedHealthRow, FetchOutcome
from idhazh.contracts.file_envelope import RowIdentity
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.host_fingerprint import (
    HOST_HARDWARE_VERSION,
    HOST_MODEL_FIELDS,
    LEGACY_CPU_FIELDS,
    HostFingerprintRow,
    HostHardwareRow,
)
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_shards import RunShards, RunShardsProvenance
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import keys
from idhazh.ledger.judge_contract import JudgeLedgerDeclaration
from ledger.test_ledger_column_parity import OWNED_IN_TYPESCRIPT

pytestmark = [pytest.mark.contract, pytest.mark.slow]

DAY: Final = "2026-12-01"
RUN: Final = f"{DAY}-1"
PACKAGE: Final = REPO_ROOT / "packages" / "ledger-file-writer"

#: What Python said when it refused, matched to the closed word the TypeScript refusal carries.
REFUSALS: Final = {
    "conflicting harvest receipt": "conflicting-harvest-receipt",
    "conflicting observations": "conflicting-observations",
    "would discard a historical reading": "host-history-discarded",
    "requires only": "foreign-ledger-row",
}


def _unit(number: int) -> str:
    return f"00000000-0000-5000-8000-{number:012d}"


def stored(
    which: LedgerName, row: Any, *, unit: int, attempt: int = 1, job: str | None = "assemble",
    pipeline: str | None = None, task: str | None = None, provenance: RunShardsProvenance | None = None,
) -> ledger.LedgerStoredRow:
    """One row as a file holds it: the identity cells a writer stamped, and the row."""
    return ledger.StoredRow(
        identity=RowIdentity(
            ledger=which, covers=DAY, run_id=RUN, attempt=attempt, job=job, shard=0,
            pipeline_name=pipeline, task_name=task, unit_id=_unit(unit),
        ),
        row=row, provenance=provenance,
    )


@dataclass(frozen=True)
class Case:
    name: str
    which: LedgerName
    files: list[list[ledger.LedgerStoredRow]]
    preserve_history: bool = False


def lead(run: str, *, age_hours: float | None = None) -> SelectedTopStoryRow:
    return SelectedTopStoryRow(
        version=SelectedTopStoryRow.schema_version(), date=DAY, run_id=f"{DAY}-{run}", digest_revision=1,
        digest_sha256="a" * 64, assembly_git_sha="b" * 40, algorithm="centroid-cluster-and-watchlist",
        algorithm_version="2026-12-05", selection_config_sha256="c" * 64, position=1, leads_selected=1,
        item_id="world-01", source_id="example-wire", cluster_anchor_item_id="world-01", score=1.5,
        shared_subject_term=0.0, multi_outlet_term=0.0, faithful_outlets_today=1, freshness=1.0,
        reason_kind="watchlist", from_yesterday=False, from_desk_fallback=False, age_hours=age_hours,
    )


def feed(checked_at: str, *, outcome: FetchOutcome = FetchOutcome.OK, items: int = 3) -> FeedHealthRow:
    return FeedHealthRow(
        run_id=RUN, date=DAY, feed_id="feed-a", checked_at=checked_at, outcome=outcome, items=items,
    )


def receipt(attempt: int, *, observed_items: int | None = None) -> HarvestCorpusRun:
    return HarvestCorpusRun(
        version="2026-12-06", run_id=RUN, attempt=attempt, date=DAY, digest_date=DAY,
        observed_at_utc=f"{DAY}T00:00:00Z", trigger="scheduled", status="unchanged", input_coverage="read",
        observed_items=observed_items,
    )


def counted(shards: int | None, written_at_ms: int, file_id: str, *, unit: int) -> ledger.LedgerStoredRow:
    return stored(
        LedgerName.RUN_SHARDS,
        RunShards(version=RunShards.schema_version(), date=DAY, run_id=RUN, shards=shards),
        unit=unit,
        provenance=RunShardsProvenance(written_at_ms=written_at_ms, file_id=file_id),
    )


def cluster(date: str, revision: int, *, published: int = 0) -> StoryClustersRow:
    return StoryClustersRow(
        version="2026-12-07", date=date, observation_revision=revision, digest_revision=1,
        digest_sha256="d" * 64, recipe_sha256="c" * 64, assembly_git_sha="a" * 40, accepted_base="b" * 40,
        source_delivery=RUN, items_published=published, items_grouping_eligible=0, items_folded=0,
        groups_with_folds=0, largest_group_size=0,
        active=AcceptedActiveSlice(cutoff=datetime.fromisoformat(date).replace(tzinfo=UTC), clusters=()),
        lifecycle=(),
    )


def hardware(*, shard: int = 0, **cells: Any) -> HostHardwareRow:
    return HostHardwareRow(
        version=HOST_HARDWARE_VERSION, date=DAY, run_id=RUN, job=None, pipeline_name="digest",
        task_name="work", shard=shard, measured_at=f"{DAY}T00:03:00Z", cpu_logical_processors=4,
        machine_memory_total_mib=16383.75, **cells,
    )


def model(*, version: str = "2026-10-26", model_load_ms: float = 123.5) -> HostFingerprintRow:
    return HostFingerprintRow(
        version=version, date=DAY, run_id=RUN, job=None, pipeline_name="digest", task_name="work",
        shard=0, measured_at=f"{DAY}T00:01:00Z", model_load_ms=model_load_ms, server_prompt_tokens=321,
        server_prompt_seconds=1.25,
    )


def host(row: Any, *, unit: int, attempt: int = 1) -> ledger.LedgerStoredRow:
    return stored(
        LedgerName.HOST_FINGERPRINT, row, unit=unit, attempt=attempt, job=None, pipeline="digest", task="work",
    )


def labelled() -> HostFingerprintRow:
    """A retained row that names the job beside its task and holds no model reading."""
    return HostFingerprintRow(
        version="2026-10-26", date=DAY, run_id=RUN, job="work", pipeline_name="digest", task_name="work",
        shard=0, measured_at=f"{DAY}T00:01:00Z",
    )


def dict_row(which: LedgerName, cells: dict[str, Any], *, unit: int, attempt: int = 1) -> ledger.LedgerStoredRow:
    """A row given as its cells, read by name as `settle_rows` reads the native judge ledgers' rows.

    An item-health row is 150 cells wide, and the key and the preference of an item-health, hand-mark or
    story-grouping row read only the cells given here.
    """
    return stored(which, cells, unit=unit, attempt=attempt)


def _item(machine_job: str | None, *, unit: int, fetch_ms: int | None = None) -> ledger.LedgerStoredRow:
    return dict_row(
        LedgerName.ITEM_HEALTH,
        {"date": DAY, "run_id": RUN, "item_id": "item-1", "machine_job": machine_job, "fetch_ms": fetch_ms},
        unit=unit,
    )


def _mark(marked_on: str, *, unit: int) -> ledger.LedgerStoredRow:
    return dict_row(
        LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS,
        {"left_url": "https://a.example/", "right_url": "https://b.example/", "marked_on": marked_on},
        unit=unit,
    )


def _grouping(revision: int, note: str, *, unit: int) -> ledger.LedgerStoredRow:
    return dict_row(
        LedgerName.STORY_GROUPING, {"date": DAY, "observation_revision": revision, "note": note}, unit=unit,
    )


LEADS: Final = LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
HEALTH: Final = LedgerName.FEED_HEALTH
HARVEST: Final = LedgerName.HARVEST_CORPUS_RUNS
SHARDS: Final = LedgerName.RUN_SHARDS
CLUSTERS: Final = LedgerName.STORY_CLUSTERS
HOST: Final = LedgerName.HOST_FINGERPRINT
FIRST: Final = "00000000-0000-8000-8000-000000000001"
SECOND: Final = "00000000-0000-8000-8000-000000000002"


def _cases() -> list[Case]:
    cases = [
        # The plain rule: the latest attempt of each unit, then the first row of each key.
        Case("plain: highest attempt per unit, in the order given", LEADS, [
            [stored(LEADS, lead("1"), unit=1), stored(LEADS, lead("3"), unit=1)],
            [stored(LEADS, lead("2"), unit=2)],
            [stored(LEADS, lead("1", age_hours=2.0), unit=1, attempt=2)],
        ]),
        Case("plain: one attempt that wrote a unit twice is its later file", LEADS, [
            [stored(LEADS, lead("1"), unit=1), stored(LEADS, lead("3"), unit=1)],
            [stored(LEADS, lead("1", age_hours=2.0), unit=1)],
        ]),
        Case("plain: first row of a key two units both filed, and the cell only the dropped row filled", LEADS, [
            [stored(LEADS, lead("1"), unit=1)],
            [stored(LEADS, lead("1", age_hours=2.0), unit=2)],
        ]),
        # The four preferences.
        Case("feed-health: an answered read beats a newer empty one", HEALTH, [
            [stored(HEALTH, feed("2026-12-01T10:00:00Z"), unit=1)],
            [stored(HEALTH, feed("2026-12-01T11:00:00Z", items=0), unit=2)],
        ]),
        Case("feed-health: an answered read replaces an older empty one", HEALTH, [
            [stored(HEALTH, feed("2026-12-01T10:00:00Z", items=0), unit=1)],
            [stored(HEALTH, feed("2026-12-01T09:00:00Z"), unit=2)],
        ]),
        Case("feed-health: a definitely later check replaces", HEALTH, [
            [stored(HEALTH, feed("2026-12-01T10:00:00Z"), unit=1)],
            [stored(HEALTH, feed("2026-12-01T10:00:01Z"), unit=2)],
        ]),
        Case("feed-health: an overlapping check does not", HEALTH, [
            [stored(HEALTH, feed("2026-12-01T10:00:00Z"), unit=1)],
            [stored(HEALTH, feed("2026-12-01T10:00:00.500Z"), unit=2)],
        ]),
        Case("feed-health: two failures, the later one replaces", HEALTH, [
            [stored(HEALTH, feed("2026-12-01T10:00:00Z", outcome=FetchOutcome.TRANSIENT, items=0), unit=1)],
            [stored(HEALTH, feed("2026-12-01T10:05:00Z", outcome=FetchOutcome.BLOCKED, items=0), unit=2)],
        ]),
        Case("feed-health: a row that cannot be ordered keeps the kept row", HEALTH, [
            [stored(HEALTH, feed("2026-12-01T10:00:00Z"), unit=1)],
            [dict_row(
                HEALTH, {**feed("2026-12-01T10:00:00Z").model_dump(mode="json"), "checked_at": "yesterday"}, unit=2,
            )],
        ]),
        Case("item-health: the row that names its machine wins, filed second", LedgerName.ITEM_HEALTH, [
            [_item(None, unit=1, fetch_ms=40)], [_item("work", unit=2)],
        ]),
        Case("item-health: the row that names its machine wins, filed first", LedgerName.ITEM_HEALTH, [
            [_item("work", unit=1)], [_item(None, unit=2, fetch_ms=40)],
        ]),
        Case("item-health: two machines leave the first", LedgerName.ITEM_HEALTH, [
            [_item("work", unit=1)], [_item("assemble", unit=2)],
        ]),
        Case("holdout-pairs: a later mark wins", LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS, [
            [_mark("2026-09-19", unit=1)], [_mark("2026-10-08", unit=2)],
        ]),
        Case("holdout-pairs: the same day filed later wins", LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS, [
            [_mark("2026-09-19", unit=1)], [_mark("2026-09-19", unit=2)],
        ]),
        Case("holdout-pairs: an earlier mark does not", LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS, [
            [_mark("2026-09-19", unit=1)], [_mark("2026-09-18", unit=2)],
        ]),
        Case("story-grouping: a higher revision replaces", LedgerName.STORY_GROUPING, [
            [_grouping(1, "a", unit=1)], [_grouping(2, "b", unit=2)],
        ]),
        Case("story-grouping: a lower revision does not", LedgerName.STORY_GROUPING, [
            [_grouping(2, "a", unit=1)], [_grouping(1, "b", unit=2)],
        ]),
        Case("story-grouping: the same observation twice is one", LedgerName.STORY_GROUPING, [
            [_grouping(1, "a", unit=1)], [_grouping(1, "a", unit=2)],
        ]),
        Case("story-grouping: two different observations at one revision refuse", LedgerName.STORY_GROUPING, [
            [_grouping(3, "a", unit=1)], [_grouping(3, "b", unit=2)],
        ]),
        # Every attempt of a harvest run is kept.
        Case("harvest: both attempts survive although one work unit wrote them", HARVEST, [
            [stored(HARVEST, receipt(1), unit=1, attempt=1)], [stored(HARVEST, receipt(2), unit=1, attempt=2)],
        ]),
        Case("harvest: the same attempt twice is one receipt", HARVEST, [
            [stored(HARVEST, receipt(1), unit=1)], [stored(HARVEST, receipt(1), unit=2)],
        ]),
        Case("harvest: a different receipt for one attempt refuses", HARVEST, [
            [stored(HARVEST, receipt(1), unit=1)], [stored(HARVEST, receipt(1, observed_items=1), unit=2)],
        ]),
        Case("harvest: a row of another ledger refuses", HARVEST, [
            [stored(HARVEST, receipt(1), unit=1), stored(LEADS, lead("1"), unit=2)],
        ]),
        # The last numeric run-shards count, by the order the rows were first filed in.
        Case("run-shards: a number beats a later unknown", SHARDS, [
            [counted(4, 100, FIRST, unit=1)], [counted(None, 900, SECOND, unit=2)],
        ]),
        Case("run-shards: a later number replaces an unknown", SHARDS, [
            [counted(None, 900, SECOND, unit=1)], [counted(4, 100, FIRST, unit=2)],
        ]),
        Case("run-shards: the later filing wins between numbers", SHARDS, [
            [counted(4, 100, SECOND, unit=1)], [counted(5, 200, FIRST, unit=2)],
        ]),
        Case("run-shards: the larger file id wins a tied instant", SHARDS, [
            [counted(4, 100, FIRST, unit=1)], [counted(5, 100, SECOND, unit=2)],
        ]),
        Case("run-shards: a full tie keeps the first", SHARDS, [
            [counted(4, 100, FIRST, unit=1)], [counted(5, 100, FIRST, unit=2)],
        ]),
        Case("run-shards: no work unit ranking applies", SHARDS, [
            [counted(4, 100, FIRST, unit=1), counted(5, 200, SECOND, unit=1)],
        ]),
        # Every accepted revision of a day, sorted.
        Case("story-clusters: sorted by day and revision whatever the order of the files", CLUSTERS, [
            [stored(CLUSTERS, cluster("2026-12-02", 1), unit=1)], [stored(CLUSTERS, cluster(DAY, 10), unit=2)],
            [stored(CLUSTERS, cluster(DAY, 2), unit=3)], [stored(CLUSTERS, cluster(DAY, 9), unit=4)],
        ]),
        Case("story-clusters: the same observation twice is one", CLUSTERS, [
            [stored(CLUSTERS, cluster(DAY, 1), unit=1)], [stored(CLUSTERS, cluster(DAY, 1), unit=2)],
        ]),
        Case("story-clusters: two different observations at one revision refuse", CLUSTERS, [
            [stored(CLUSTERS, cluster(DAY, 1), unit=1)], [stored(CLUSTERS, cluster(DAY, 1, published=1), unit=2)],
        ]),
        Case("story-clusters: a row of another ledger refuses", CLUSTERS, [
            [stored(CLUSTERS, cluster(DAY, 1), unit=1), stored(LEADS, lead("1"), unit=2)],
        ]),
    ]
    superseded = [[host(model(), unit=1, attempt=1)], [host(hardware(), unit=1, attempt=2)]]
    cases += [
        # The host key, the unit ranking per record, and the guard with and without its refusal.
        Case("host: a unit ranks per record, so another shard never supersedes this one", HOST, [
            [host(hardware(), unit=1, attempt=1)], [host(hardware(shard=1), unit=1, attempt=2)],
        ]),
        Case("host: a later attempt of one unit and record replaces the earlier one", HOST, [
            [host(hardware(), unit=1, attempt=1)], [host(hardware(vm_size="D4"), unit=1, attempt=2)],
        ]),
        Case("host: the first of two units that filed one record, and the cell only the dropped row held", HOST, [
            [host(hardware(), unit=1)], [host(hardware(vm_size="D4"), unit=2)],
        ]),
        Case("host: a job-only record and a task record are two records", HOST, [
            [host(hardware(), unit=1)],
            [stored(HOST, HostFingerprintRow(
                version="2026-10-26", date=DAY, run_id=RUN, job="work", shard=0, measured_at=f"{DAY}T00:01:00Z",
            ), unit=2, job="work")],
        ]),
        Case("host: the guard lets a reader see the current row", HOST, superseded),
        Case("host: the guard refuses to discard a historical reading", HOST, superseded, preserve_history=True),
        Case("host: the guard lets a reading go that the kept row carries", HOST, [
            [host(model(), unit=1, attempt=1)], [host(model(version="2026-11-28"), unit=1, attempt=2)],
        ], preserve_history=True),
        Case("host: the guard refuses a reading the kept row reads differently under another stamp", HOST, [
            [host(model(), unit=1, attempt=1)],
            [host(model(version="2026-11-28", model_load_ms=99.0), unit=1, attempt=2)],
        ], preserve_history=True),
        Case("host: the guard allows a different reading under one stamp", HOST, [
            [host(model(), unit=1, attempt=1)], [host(model(model_load_ms=99.0), unit=1, attempt=2)],
        ], preserve_history=True),
        Case("host: a current capture holds nothing historical", HOST, [
            [host(hardware(), unit=1, attempt=1)], [host(model(), unit=1, attempt=2)],
        ], preserve_history=True),
        Case("host: the guard also refuses when the only cell lost is the job label", HOST, [
            [host(labelled(), unit=1, attempt=1)], [host(hardware(), unit=1, attempt=2)],
        ], preserve_history=True),
        Case("host: a row of another ledger refuses", HOST, [
            [host(hardware(), unit=1), stored(LEADS, lead("1"), unit=2)],
        ]),
    ]
    return cases


CASES: Final = _cases()


def _payload(held: ledger.LedgerStoredRow) -> dict[str, Any]:
    cells = held.row if isinstance(held.row, dict) else held.row.model_dump(mode="json")
    provenance = {} if held.provenance is None else held.provenance.model_dump(mode="json")
    return {"identity": held.identity.model_dump(mode="json"), "row": {**cells, **provenance}}


@pytest.fixture(scope="module")
def typescript() -> dict[str, Any]:
    """Every case settled by the declared TypeScript strategies, in one run of the package's own script."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the TypeScript settlement"
    request = {"cases": [
        {
            "name": case.name, "ledger": case.which.value, "preserve_history": case.preserve_history,
            "files": [[_payload(held) for held in rows] for rows in case.files],
        }
        for case in CASES
    ]}
    completed = subprocess.run(
        [bun, "run", "test/print-settled-ledger-rows.ts"], cwd=PACKAGE, input=json.dumps(request),
        capture_output=True, text=True, timeout=300, check=False,
    )
    assert completed.returncode == 0, completed.stderr
    reply: dict[str, Any] = json.loads(completed.stdout)
    return reply


def _python(case: Case, caplog: pytest.LogCaptureFixture) -> dict[str, Any]:
    order = {id(held): index for index, held in enumerate(held for rows in case.files for held in rows)}
    caplog.clear()
    try:
        with caplog.at_level("WARNING"):
            settled = ledger.settle_registered_rows(
                case.files, ledger.door_key(case.which), ledger=case.which,
                preserve_host_history=case.preserve_history,
            )
    except ValueError as refusal:
        words = [reason for said, reason in REFUSALS.items() if said in str(refusal)]
        assert len(words) == 1, f"Python refused in words this test does not map: {refusal}"
        return {"refused": words[0]}
    dropped = [
        re.fullmatch(r".*key=(?P<key>.*) cell=(?P<cell>\S+)", record.getMessage())
        for record in caplog.records if "dropped a cell" in record.getMessage()
    ]
    return {
        "kept": [order[id(held)] for held in settled],
        "dropped_cells": [(found.group("key"), found.group("cell")) for found in dropped if found is not None],
    }


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.name)
def test_both_settle_the_same_rows_the_same_way(
    case: Case, typescript: dict[str, Any], caplog: pytest.LogCaptureFixture,
) -> None:
    python = _python(case, caplog)
    reply = next(result for result in typescript["results"] if result["name"] == case.name)

    if "refused" in python:
        assert reply.get("refused") == python["refused"]
        return
    assert "refused" not in reply, reply
    assert reply["kept"] == python["kept"]
    assert [(",".join(notice["key"]), notice["cell"]) for notice in reply["dropped_cells"]] == python["dropped_cells"]
    # Python kept a row it could not order without a word; the TypeScript says so, and keeps the same row.
    assert len(reply["unreadable"]) == (1 if case.name.endswith("cannot be ordered keeps the kept row") else 0)


def test_every_declared_key_is_the_key_of_the_door_table(typescript: dict[str, Any]) -> None:
    declared = {entry["ledger"]: entry for entry in typescript["declared"] if entry["storage"] == "door"}
    door = {which.value for which in keys.door_table_ledgers()}

    assert door <= set(declared)
    assert set(declared) - door <= {which.value for which in OWNED_IN_TYPESCRIPT}
    for which in keys.door_table_ledgers():
        assert declared[which.value]["key"] == list(keys.door_key(which)), which.value


def test_a_ledger_is_dateless_exactly_when_its_python_contract_has_no_date_cell(typescript: dict[str, Any]) -> None:
    declared = {entry["ledger"]: entry["dateless"] for entry in typescript["declared"]}

    for which in keys.door_table_ledgers():
        contract = keys.door_contract(which)
        columns = (
            {column.name for column in contract.columns} if isinstance(contract, JudgeLedgerDeclaration)
            else set(contract.model_fields)
        )
        assert declared[which.value] == (ledger.DATE_CELL not in columns), which.value


def test_the_host_guard_names_the_cells_python_names(typescript: dict[str, Any]) -> None:
    assert typescript["host_model_fields"] == sorted(HOST_MODEL_FIELDS)
    assert typescript["legacy_cpu_fields"] == sorted(LEGACY_CPU_FIELDS)
