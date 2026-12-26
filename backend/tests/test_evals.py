"""Check retained measurements, checker identity and historical eval-row reads."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError
from support.ledger import seed_scores
from support.paths import CONTRACT_FIXTURES_DIR, read_text

from idhazh import native_ledger
from idhazh.contracts.base import ServerJob
from idhazh.contracts.eval_row import ConfidenceBand, EvalRow
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.evals import writer
from idhazh.evals.metrics import scorer_version


#: The writer every case below files as. `assemble` is the job that scores a
#: whole day and it runs one shard, so this is what a finished run leaves. A
#: case that needs a second writer names its own.
def a_scoring_run(date: str) -> str:
    """The run that scored one UTC day."""
    return f"{date}-1"


def put(
    state: Path,
    rows: Sequence[EvalRow],
    *,
    run_id: str | None = None,
    attempt: int = 1,
) -> int:
    """One writer's measurements, filed the way a finished run files them."""
    return seed_scores(
        state,
        rows,
        run_id=run_id if run_id is not None else a_scoring_run(rows[0].date),
        attempt=attempt,
    )


_RETIRED_READINGS = {
    "coverage": 0.62,
    "coherence": 0.41,
    "new_fact_rate": 0.5,
    "unsupported_numbers": 3,
    "hedge_dropped": True,
    "extractiveness": 0.95,
    "verbatim_run": 1.0,
    "self_repetition": 0.8,
    "semantic_coverage": 0.1,
    "evidential_density": 0.01,
    "speculative_density": 0.02,
    "determinism_violation": True,
}


def test_historical_eval_json_discards_only_retired_cells() -> None:
    payload = json.loads(read_text(CONTRACT_FIXTURES_DIR / "eval-row" / "high.json"))
    wide = {**payload, **_RETIRED_READINGS}
    row = EvalRow.model_validate(wide)

    assert _RETIRED_READINGS.keys().isdisjoint(row.model_dump())
    assert _RETIRED_READINGS.keys().isdisjoint(EvalRow.json_schema()["properties"])
    for key in ("version", "hhem", "hhem_full", "hhem_delta", "band", "scorer_version"):
        assert row.model_dump()[key] == payload[key]
    with pytest.raises(ValidationError, match="extra_forbidden"):
        EvalRow.model_validate({**wide, "unknown_measurement": 0.2})
    with pytest.raises(ValidationError, match="hhem_delta"):
        EvalRow.model_validate({**wide, "hhem_delta": 0.4})
    with pytest.raises(ValidationError, match="source_words"):
        EvalRow.model_validate({**wide, "source_words": wide["source_words_before_cap"] + 1})


def test_a_committed_shard_under_the_wide_header_still_parses_row_by_row() -> None:
    """The CSV half of the same migration, driven from a bounded fixture.

    A day file an earlier run wrote names both retired headings in its header
    line. `from_csv_row` has to place the cells it still knows and drop the two
    it does not, because the one-time move onto the ledger door reads every old
    CSV day of the eval ledger through it.
    """
    row = EvalRow.from_json(read_text(CONTRACT_FIXTURES_DIR / "eval-row" / "high.json"))
    wide_cells = {**row.csv_row(), **{key: str(value) for key, value in _RETIRED_READINGS.items()}}
    wide_cells["source_word_count"] = wide_cells.pop("source_words_before_cap")
    wide_cells["source_seen_word_count"] = wide_cells.pop("source_words")

    read_back = EvalRow.from_csv_row(wide_cells)

    assert read_back == row
    assert read_back.csv_row().keys() == set(EvalRow.csv_columns())
    assert _RETIRED_READINGS.keys().isdisjoint(read_back.csv_row())


# --- The version a row is written under --------------------------------------


def test_scorer_version_spells_its_components() -> None:
    version = scorer_version(
        scorer_id="hhem-2.1-open",
        scorer_revision="a1b2c3d4e5f6",
        weights_sha256="9f8e7d6c" + "0" * 56,
        evaluation=EvaluationConfig(),
    )
    assert (
        version == "hhem-2.1-open@a1b2c3d4;weights-9f8e7d6c;metrics-6;"
        "window=900/150/anchored;bands=0.80/0.50"
    )


def test_a_moved_window_moves_the_scorer_version() -> None:
    """A different premise is a different measurement, so rows must not pool.

    Both halves of the geometry count. The size decides how much article one
    score saw; the overlap decides how many windows the max is taken over.
    """
    args = {
        "scorer_id": "hhem-2.1-open",
        "scorer_revision": "a1b2c3d4e5f6",
        "weights_sha256": "9f8e7d6c" + "0" * 56,
    }
    assert scorer_version(evaluation=EvaluationConfig(), **args) != scorer_version(
        evaluation=EvaluationConfig(chunk_words=1800), **args
    )
    assert scorer_version(evaluation=EvaluationConfig(), **args) != scorer_version(
        evaluation=EvaluationConfig(chunk_overlap_words=300), **args
    )


def test_an_overlap_at_or_above_the_window_is_refused() -> None:
    """The chunker clamps the step to one word, so it walks rather than fails.

    A 4,000-word article at a zero step is 3,101 scorer passes instead of six.
    That is a job that never finishes, which is the worst way for a config typo
    to show up.
    """
    with pytest.raises(ValidationError, match="chunk_overlap_words must sit below"):
        EvaluationConfig(chunk_words=900, chunk_overlap_words=900)


def test_a_moved_band_moves_the_scorer_version() -> None:
    """A threshold change makes a derived column mean something else."""
    args = {
        "scorer_id": "hhem-2.1-open",
        "scorer_revision": "a1b2c3d4e5f6",
        "weights_sha256": "9f8e7d6c" + "0" * 56,
    }
    assert scorer_version(evaluation=EvaluationConfig(), **args) != scorer_version(
        evaluation=EvaluationConfig(band_high_min=0.85), **args
    )


def test_the_scorer_version_no_longer_names_a_counterweight_nothing_reads() -> None:
    """It carried a `lead=` component until 2026-09-24.

    The band input behind it is retired, so the string stops naming it - which
    moves every row's `scorer_version` once and restarts the run-day count in
    `evaluation.label_min_run_days`. Pinned here so a later change that puts a
    dead threshold back into the stamp fails rather than lands.
    """
    stamp = scorer_version(
        scorer_id="hhem-2.1-open",
        scorer_revision="a1b2c3d4e5f6",
        weights_sha256="9f8e7d6c" + "0" * 56,
        evaluation=EvaluationConfig(),
    )
    assert "lead=" not in stamp
    assert stamp.endswith("bands=0.80/0.50")


# --- Filing measurements -------------------------------------------------------


def test_every_filed_day_and_scorer_is_read_back(tmp_path: Path) -> None:
    """Distinct scorer identities survive filing, including rows from different months."""
    january = [_measurement(number) for number in range(6)]
    february = [
        row.model_copy(update={"date": "2026-02-03", "run_id": "2026-02-03-1"})
        for row in (_measurement(80), _measurement(81))
    ]
    retaken = january[0].model_copy(update={"scorer_version": "hhem-2.2-open@cccccccc;metrics-4"})
    rows = [*january, retaken, *february]
    state = tmp_path / "state"
    expected = {writer.observation(row.model_dump(mode="json")) for row in rows}

    assert len(expected) == len(rows), "the fixture repeated an observation"
    assert put(state, rows) == len(rows)

    produced = {writer.observation(record) for record in writer.records(state)}
    assert produced == expected
    assert sorted({
        row.date
        for row in native_ledger.load_ledger_rows(
            state, LedgerName.SUMMARY_QUALITY_EVALS, model=EvalRow
        )
    }) == [
        "2026-01-09",
        "2026-02-03",
    ]


def _opened_bytes(
    monkeypatch: pytest.MonkeyPatch, root: Path, work: Callable[[], object]
) -> dict[str, int]:
    """What `work` opened under `root`, by relative path, in bytes.

    Measured at the file boundary rather than by timing, so the answer is the
    same on a loaded machine. `Path.open` is where every read in this module
    goes, so a spy on it counts real I/O and mocks nothing (Guardrail #7).
    """
    real = Path.open
    opened: dict[str, int] = {}

    def spy(self: Path, *args: Any, **kwargs: Any) -> Any:
        try:
            relative = self.resolve().relative_to(root.resolve()).as_posix()
        except ValueError:
            relative = ""
        if relative:
            opened[relative] = opened.get(relative, 0) + (
                self.stat().st_size if self.is_file() else 0
            )
        return real(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", spy)
    try:
        work()
    finally:
        monkeypatch.undo()
    return opened


def _measurement(number: int) -> EvalRow:
    """One fixture-backed eval row with distinct item and measurement identities."""
    return _scored_row(0).model_copy(
        update={
            "item_id": f"ai-{number:05d}",
            "url_key": hashlib.sha256(f"index-url-{number}".encode("ascii")).hexdigest(),
            "output_digest": hashlib.sha256(f"index-out-{number}".encode("ascii")).hexdigest(),
        }
    )


def _read_measurements(state: Path) -> list[tuple[str, ...]]:
    """Every measurement the ledger's reader hands back, one entry per row read."""
    return sorted(writer.observation(record) for record in writer.records(state))


def _measurements_of(rows: Sequence[EvalRow]) -> list[tuple[str, ...]]:
    """The measurements these rows are, one entry per distinct measurement."""
    return sorted({writer.observation(row.model_dump(mode="json")) for row in rows})


@pytest.mark.parametrize(
    ("job", "attempt"),
    [
        pytest.param(ServerJob.ASSEMBLE, 1, id="assemble-after-the-shard"),
        pytest.param(ServerJob.WORK, 2, id="the-shard-re-run"),
    ],
)
def test_one_measurement_filed_twice_on_one_day_is_read_once(
    tmp_path: Path, job: ServerJob, attempt: int
) -> None:
    """A work shard files its rows, then assemble or a re-run of the shard files them again.

    Both files stay on disk, and the reader keeps one row per measurement a day:
    assemble's copy is a second work unit whose repeats the key removes, and a
    re-run replaces its first try.
    """
    state = tmp_path / "state"
    rows = [_measurement(number) for number in range(4)]
    run_id = a_scoring_run(rows[0].date)
    again = [*rows, _measurement(9)]

    assert seed_scores(state, rows, run_id=run_id, job=ServerJob.WORK) == len(rows)
    assert seed_scores(state, again, run_id=run_id, job=job, attempt=attempt) == len(again)

    assert _read_measurements(state) == _measurements_of(again), "one measurement was read twice"


def test_a_repeat_on_another_day_is_kept_under_each_day_and_once_in_the_whole_ledger(
    tmp_path: Path,
) -> None:
    """The same words filed on two days: each day keeps its row, and a read of every day keeps one.

    Accepted on purpose: no index recognises a measurement across days, so a
    named day's read still shows what that day filed, while a whole-ledger read
    settles once and keeps the earlier row.
    """
    state = tmp_path / "state"
    original = _measurement(0)
    later = original.model_copy(update={"date": "2026-02-03", "run_id": "2026-02-03-1"})

    assert put(state, [original]) == 1
    assert put(state, [later]) == 1
    days = [original.date, later.date]
    assert native_ledger.load_days(
        state, LedgerName.SUMMARY_QUALITY_EVALS, days, model=EvalRow
    ) == [original, later]
    assert list(writer.records(state)) == [original.csv_row()]


def test_two_copies_in_one_write_are_read_once(tmp_path: Path) -> None:
    state = tmp_path / "state"
    row = _measurement(0)

    assert put(state, [row, row]) == 2
    assert list(writer.records(state)) == [row.csv_row()]


def test_filing_opens_no_file_already_on_disk(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Guardrail #12, as files rather than as a clock.

    The writer adds one new file a day and reads nothing first, so no history
    it has filed before can make the next write cost more. The second write is
    another run's, so it is a work unit of its own rather than a re-run that
    replaces the first.
    """
    state = tmp_path / "state"
    first = [_measurement(number) for number in range(3)]
    put(state, first)
    before = {path.relative_to(state).as_posix() for path in state.rglob("*") if path.is_file()}
    assert before, "nothing was filed first, so this proves nothing"

    opened = _opened_bytes(
        monkeypatch, state, lambda: put(state, [_measurement(9)], run_id="2026-01-09-2")
    )

    assert not set(opened) & before, f"the writer read {sorted(set(opened) & before)} first"
    assert _read_measurements(state) == _measurements_of([*first, _measurement(9)])


def _scored_row(number: int) -> EvalRow:
    """One eval row off the committed fixture, unique in every key field."""
    base = json.loads(read_text(CONTRACT_FIXTURES_DIR / "eval-row" / "high.json"))
    faithfulness = round(0.55 + number / 20, 4)
    return EvalRow.model_validate(
        {
            **base,
            "date": "2026-01-09",
            "run_id": "2026-01-09-1",
            "item_id": f"ai-{number:02d}",
            "url_key": hashlib.sha256(f"url-{number}".encode("ascii")).hexdigest(),
            "output_digest": hashlib.sha256(f"out-{number}".encode("ascii")).hexdigest(),
            "hhem": faithfulness,
            "hhem_full": faithfulness,
            "hhem_delta": 0.0,
            "band": ConfidenceBand.HIGH.value
            if faithfulness >= 0.80
            else ConfidenceBand.MEDIUM.value,
            "scored_at": "2026-01-09T06:18:02Z",
        }
    )
