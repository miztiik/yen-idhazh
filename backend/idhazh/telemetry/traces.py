"""Where on disk does one shard's committed trace live?

Where a raw trace lands once it is committed rather than left under gitignored
`backend/var/`. The rollup is the record of a run; a raw trace is evidence with a
short life, kept only so an operator can open a recent run. The gardener's
`traces` task deletes whole files past its window, because a trace is a lookup
and a fold of it would invent a total nobody reads (`docs/concepts/telemetry.md`).
"""

from __future__ import annotations

import re
import sys
from datetime import date
from functools import cache
from pathlib import Path
from typing import Final, NamedTuple

from idhazh.contracts.base import RUN_ID_PATTERN, ServerJob
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import Grain
from idhazh.ledger_registry import STATE_DIRNAME, read_registry, registry_entries

#: A trace is JSON lines, one file a writer inside a day folder, named for that
#: writer rather than minted by the ledger door.
TRACE_SUFFIX: Final = ".jsonl"

PRE_IDENTITY_TRACE: Final = re.compile(r"[0-9]+-[0-9]{2}", re.ASCII)


class TraceSegmentName(NamedTuple):
    """One writer's filename, read back into its identity."""

    run_id: str
    attempt: int
    job: ServerJob
    shard: int


_SEGMENT_NAME: Final = re.compile(
    rf"(?P<run_id>{RUN_ID_PATTERN[1:-1]})"
    r"-(?P<attempt>[0-9]+)"
    rf"-(?P<job>{'|'.join(job.value for job in ServerJob)})"
    r"-(?P<shard>[0-9]{2})",
    re.ASCII,
)


def trace_segment_name(
    *, run_id: str, attempt: int, job: ServerJob, shard: int
) -> str:
    """The one writer identity grammar used for a committed trace."""
    return f"{run_id}-{attempt}-{job.value}-{shard:02d}{TRACE_SUFFIX}"


def parse_trace_segment_name(path: Path) -> TraceSegmentName:
    """Read one trace's writer identity, or name the malformed filename."""
    match = _SEGMENT_NAME.fullmatch(path.stem) if path.suffix == TRACE_SUFFIX else None
    if match is None:
        raise ValueError(
            f"{path.name} is not a writer's trace. A trace is "
            f"<run_id>-<attempt>-<job>-<shard>{TRACE_SUFFIX}."
        )
    return TraceSegmentName(
        run_id=match["run_id"],
        attempt=int(match["attempt"]),
        job=ServerJob(match["job"]),
        shard=int(match["shard"]),
    )


def _trace_day(run_id: str) -> str:
    """The day a run id names: `2026-08-21-1` -> `2026-08-21`.

    A `RunId` is `<YYYY>-<MM>-<DD>-<ordinal>` and the ordinal carries no dash, so
    a plain split gives exactly four parts. A trace carries no date cell of its
    own, so the run id is what says which day the file belongs under.
    """
    parts = run_id.split("-")
    if len(parts) != 4 or not parts[3].isdigit():
        raise ValueError(f"run id {run_id!r} is not <YYYY>-<MM>-<DD>-<ordinal>")
    return "-".join(_day_segments("-".join(parts[:3])))


def _day_segments(value: str) -> tuple[str, str, str]:
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise ValueError(f"{value!r} is not a YYYY-MM-DD UTC day") from error
    if parsed.isoformat() != value:
        raise ValueError(f"{value!r} is not a canonical YYYY-MM-DD UTC day")
    return value[:4], value[5:7], value[8:10]


@cache
def _committed_trace_prefix() -> tuple[str, ...]:
    entry = registry_entries(read_registry())[LedgerName.TRACES]
    if entry.grain is not Grain.DAY_TREE:
        raise ValueError("the traces registry entry is not a day tree")
    return entry.prefix


def _trace_prefix() -> tuple[str, ...]:
    # Trial writers already carry an override in the retained path registry.
    if "idhazh.ledger.paths" in sys.modules:
        from idhazh.ledger.paths import entry

        active = entry(LedgerName.TRACES)
        if active.grain is not Grain.DAY_TREE:
            raise ValueError("the traces registry entry is not a day tree")
        return active.prefix
    return _committed_trace_prefix()


def committed_trace_day_path(state_dir: Path, date: str) -> Path:
    """Where the committed trace day lives in one state root."""
    return state_dir.joinpath(*_trace_prefix(), *_day_segments(date))


def committed_trace_relpath(
    *, run_id: str, attempt: int, job: ServerJob, shard: int
) -> str:
    """The POSIX relpath one writer's committed trace is filed under.

    `state/traces/<YYYY>/<MM>/<DD>/<run_id>-<attempt>-<job>-<shard>.jsonl`
    (section 2: relative, POSIX, minimal). The day is a directory and the file
    carries the four elements that make it this writer's own -
    `trace_segment_name` spells them, so every name written this way names one
    writer one way. The day directory is the registry's `traces` entry.
    """
    day = _trace_day(run_id)
    name = trace_segment_name(run_id=run_id, attempt=attempt, job=job, shard=shard)
    return "/".join((STATE_DIRNAME, *_trace_prefix(), *day.split("-"), name))


def committed_trace_path(
    state_dir: Path, *, run_id: str, attempt: int, job: ServerJob, shard: int
) -> Path:
    """The file one writer's committed trace is written to and pruned from."""
    name = trace_segment_name(run_id=run_id, attempt=attempt, job=job, shard=shard)
    return committed_trace_day_path(state_dir, _trace_day(run_id)) / name
