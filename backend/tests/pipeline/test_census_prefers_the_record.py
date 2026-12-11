"""Does the row a shard sealed reach the ledger, or is it rebuilt on the way?

`test_work_health_payload.py` asks whether the work stage leaves its row on
disk. This asks the other half: whether the census reads that file back. Until
it did, the row was written by the worker and then ignored, and the day's ledger
carried a rebuild from the article and the summary payloads - which between them
cannot say what the machine was, what the calls cost, or how long the item
waited.

Two writers reach that ledger. Neither appends to it: each files a raw file of
its own through the ledger door, and every reader settles the two when it reads
them - one row per key, and a row that names the machine which read the item
beats one that does not. The tests below take the question off the table at the
source rather than relying on that settlement - both writers derive the row from
the same sealed file, so they agree cell for cell and the order buys nothing.

Every test is driven from the bounded fixture plan over captured pages and
recorded replies - no network, nothing mocked (Guardrail #7), and a cost that
does not move when the archive grows (Guardrail #12).
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

import pytest
from pytest import MonkeyPatch
from support.ledger import SEED_COMMIT
from support.paths import CONFIG_DIR, FIXTURES_DIR, read_text

from idhazh import config, ledger, telemetry
from idhazh.contracts.article import Article
from idhazh.contracts.base import ServerJob
from idhazh.contracts.host_fingerprint import HOST_HARDWARE_VERSION, HostHardwareRow
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.summary import Summary
from idhazh.stages.assemble import stage_assemble
from idhazh.stages.record import stage_record
from idhazh.telemetry.census import EXTRACTION_CELLS
from idhazh.telemetry.record import HEALTH_SUFFIX

from ._builders import _work_stage, isolate_ledgers, plan

pytestmark = pytest.mark.slow

SUMMARIZE_AND_PLAN_REPLY: Final = (
    FIXTURES_DIR / "completions" / "summarize-and-plan" / "summary-and-plan.json"
)
CAPTURED_CPU: Final = "fixture CPU"
PLANNER_TIMED: Final = frozenset({"fetch_ms", "extract_ms"})


def record_the_shard(run_plan: RunPlan, settings: config.Settings) -> None:
    """The record step of the run's only shard, which the planner dealt every article."""
    stage_record(
        run_plan,
        settings=settings,
        commit_sha=SEED_COMMIT,
        shard=0,
        item_ids=[item.item_id for item in run_plan.items],
    )


def worked(
    tmp_path: Path, monkeypatch: MonkeyPatch, *, with_opening: bool = False,
) -> tuple[RunPlan, Path]:
    """One real work stage with every output root inside the test's own tree."""
    isolate_ledgers(tmp_path, monkeypatch)
    run_plan = plan()
    opening = HostHardwareRow(
        version=HOST_HARDWARE_VERSION, date=run_plan.date, run_id=run_plan.run_id,
        job=ServerJob.WORK.value, pipeline_name="digest", task_name="work", shard=0,
        cpu_model=CAPTURED_CPU,
    ) if with_opening else None
    run_plan, items_dir, _ = _work_stage(
        tmp_path,
        monkeypatch,
        run_plan=run_plan,
        replies=(SUMMARIZE_AND_PLAN_REPLY.read_bytes(),),
        native_host=opening,
    )
    assert run_plan.items, "an empty plan would exercise no census rows"
    return run_plan, items_dir


def sealed(items_dir: Path) -> dict[str, ItemHealthRow]:
    """The row each shard sealed for its item, read back off disk.

    Read inside the test rather than at module scope, so an unexpected shape
    fails the test that wanted it instead of the whole file (CLAUDE.md section
    13).
    """
    return {
        path.name.removesuffix(HEALTH_SUFFIX): ItemHealthRow.from_json(read_text(path))
        for path in sorted(items_dir.glob(f"*{HEALTH_SUFFIX}"))
    }


def committed(state_dir: Path, date: str) -> dict[str, ItemHealthRow]:
    """The row the day's ledger kept for each item, settled across its raw files."""
    rows = ledger.load_days(state_dir, LedgerName.ITEM_HEALTH, [date], model=ItemHealthRow)
    return {row.item_id: row for row in rows}


def filled(row: ItemHealthRow) -> set[str]:
    """Which of the row's columns carry a value."""
    return {name for name in ItemHealthRow.csv_columns() if getattr(row, name) is not None}


def rebuilt_from_payloads(
    items_dir: Path,
    planned: PlannedItem,
    run_plan: RunPlan,
    *,
    shard: int | None = None,
    job: ServerJob | None = None,
) -> ItemHealthRow:
    """What the census would have said with no sealed row to read.

    This is the fallback path, driven from the same payloads the run left on
    disk, so the two rows in the comparison describe one item on one run.
    `shard` and `job` are the caller's own pair, which the fallback takes and a
    preferred row ignores in favour of what the worker sealed.
    """
    article_path = items_dir / f"{planned.item_id}.article.json"
    summary_path = items_dir / f"{planned.item_id}.summary.json"
    return telemetry.census_row(
        recorded=None,
        planned=planned,
        article=Article.from_json(read_text(article_path)) if article_path.exists() else None,
        summary=Summary.from_json(read_text(summary_path)) if summary_path.exists() else None,
        date=run_plan.date,
        run_id=run_plan.run_id,
        shard=shard,
        job=job,
    )


def test_every_cell_the_shard_sealed_reaches_the_days_ledger(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The row the worker validated is the row the day keeps, cell for cell.

    The three extraction cells are the exception and they are named rather than
    excused: the work stage does not measure them, so the census lays its own
    reading over the sealed row. Everything else is the shard's own number.
    """
    run_plan, items_dir = worked(tmp_path, monkeypatch)
    state = tmp_path / "state"

    record_the_shard(run_plan, config.load(CONFIG_DIR))

    kept = committed(state, run_plan.date)
    on_disk = sealed(items_dir)
    assert set(kept) == set(on_disk) == {item.item_id for item in run_plan.items}
    assert len(kept) == len(run_plan.items)
    for item_id, row in kept.items():
        moved = {
            name
            for name in ItemHealthRow.csv_columns()
            if getattr(row, name) != getattr(on_disk[item_id], name)
        }
        assert moved <= set(EXTRACTION_CELLS), f"{item_id} lost cells its shard had measured"


def test_the_ledger_row_says_more_than_the_payloads_could(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """Preferring the sealed row has to be worth the read, so measure it here.

    The comparison is a strict superset rather than a count, because a count
    written here is a number that has to be edited every time a column starts
    being filled - and the day somebody edits it down is the day the ratchet
    stops holding.

    The two durations the planner measured are left out of the comparison: the
    shard seals them empty, and a row rebuilt from the payloads reads the zero
    the summary defaults them to, so neither side is the richer one for them.
    """
    run_plan, items_dir = worked(tmp_path, monkeypatch)
    state = tmp_path / "state"

    record_the_shard(run_plan, config.load(CONFIG_DIR))

    kept = committed(state, run_plan.date)
    for planned in run_plan.items:
        rebuild = rebuilt_from_payloads(items_dir, planned, run_plan)
        assert filled(rebuild) - PLANNER_TIMED < filled(kept[planned.item_id]), (
            f"{planned.item_id} gained nothing from the row its shard sealed"
        )


def test_which_writer_reaches_the_ledger_first_does_not_change_the_row(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The sharp edge, blunted: both writers derive the row from the same file.

    The reader settles two rows for one key, so whichever writer's file it reads
    first can decide what the day carries. That used to be a real fork, because
    the two stages ran two derivations. It is not one any more: both read the
    row the shard sealed, and this test is what says so.

    One work stage feeds both halves. Two runs would differ in every timing cell
    and prove nothing about the derivation.
    """
    settings = config.load(CONFIG_DIR)
    run_plan, _ = worked(tmp_path, monkeypatch)
    state = tmp_path / "state"

    record_the_shard(run_plan, settings)
    after_the_worker = committed(state, run_plan.date)

    for held in ledger.list_raw_files(state, LedgerName.ITEM_HEALTH, days=[run_plan.date]):
        held.path.unlink()
    stage_assemble(run_plan, settings=settings, commit_sha="a" * 40, runner="fixture")
    after_assemble = committed(state, run_plan.date)

    assert set(after_the_worker) == set(after_assemble) == {
        item.item_id for item in run_plan.items
    }
    assert len(after_the_worker) == len(run_plan.items)
    for item_id, row in after_the_worker.items():
        assert row == after_assemble[item_id], f"{item_id} depends on which writer got there first"


def test_an_item_whose_shard_sealed_nothing_still_gets_a_census_line(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The fallback earns its place on a run whose worker died mid-item.

    Nothing sealed a row for that item, so there is nothing to prefer. The day
    still needs a line for it, and the line says what the payloads can say - the
    answer to "why is this column empty" is "no shard recorded this item", not
    "the census dropped it".
    """
    run_plan, items_dir = worked(tmp_path, monkeypatch, with_opening=True)
    state = tmp_path / "state"
    orphan = run_plan.items[0]
    (items_dir / f"{orphan.item_id}{HEALTH_SUFFIX}").unlink()

    record_the_shard(run_plan, config.load(CONFIG_DIR))

    kept = committed(state, run_plan.date)
    # `stage_record` runs as shard 0 of 1 in the `work` job here and stamps both
    # on a row it rebuilt, which is the one moment either is known.
    rebuild = rebuilt_from_payloads(items_dir, orphan, run_plan, shard=0, job=ServerJob.WORK)
    assert set(kept) == {item.item_id for item in run_plan.items}
    assert filled(kept[orphan.item_id]) - set(EXTRACTION_CELLS) == filled(rebuild) - set(
        EXTRACTION_CELLS
    ), "the fallback row says something the payloads cannot"
    assert kept[orphan.item_id].cpu_model is None
    assert {
        (row.cpu_model, row.machine_job, row.machine_pipeline_name, row.machine_task_name,
         row.machine_shard)
        for item_id, row in kept.items() if item_id != orphan.item_id
    } == {(CAPTURED_CPU, ServerJob.WORK, "digest", "work", 0)}
    assert str(kept[orphan.item_id].machine_job) == ServerJob.WORK.value, (
        "the stage that rebuilt the row knows which job it is, even where the shard sealed nothing"
    )


def test_work_then_assemble_leaves_one_row_per_item(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The Oracle for moving the item census onto the ledger door.

    Both writers run in the order a real day runs them - a work shard as each
    item settles, then assemble over the whole day - and the two things that
    would say the move went wrong are checked together, because each one hides
    a different failure and either alone passes while the other is broken.

    **One raw file a writer.** The shard and assemble each file the day once,
    each under its own writer identity, so a stage that filed a file per item,
    or filed as the other writer, shows here as a count rather than as a slow
    read later.

    **Exactly one row per item.** Both writers recorded the plan, so a reader
    that did not settle them would return two rows per item, and every count taken off
    this ledger - a feed's share of the day, the day's own metrics - would read
    double.

    What this cannot settle is a production-scale row count: a bounded fixture plan
    over captured pages is a shape check, not a load test.
    """
    settings = config.load(CONFIG_DIR)
    run_plan, _ = worked(tmp_path, monkeypatch)
    state = tmp_path / "state"

    record_the_shard(run_plan, settings)
    assert ledger.list_raw_files(state, LedgerName.ITEM_HEALTH, days=[run_plan.date]), (
        "the work stage filed nothing, so the rest of this proves nothing"
    )
    stage_assemble(run_plan, settings=settings, commit_sha="a" * 40, runner="fixture")

    filed = ledger.list_raw_files(state, LedgerName.ITEM_HEALTH, days=[run_plan.date])
    assert sorted(str(held.envelope.identity.job) for held in filed) == sorted(
        [ServerJob.WORK.value, ServerJob.ASSEMBLE.value]
    ), "each writer files the day once, under its own writer identity"

    rows = ledger.load_days(state, LedgerName.ITEM_HEALTH, [run_plan.date], model=ItemHealthRow)
    assert sorted(row.item_id for row in rows) == sorted(item.item_id for item in run_plan.items)
    assert len(rows) == len(run_plan.items)
