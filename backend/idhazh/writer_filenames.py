"""How identity-bearing writer files are named and read back.

The grammar is shared by retained ledger files and committed trace files, so
production trace readers do not need to load the retained Python ledger
package.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Final, NamedTuple

from idhazh.contracts.base import RUN_ID_PATTERN, ServerJob
from idhazh.ledger_registry import STATE_DIRNAME


class SegmentName(NamedTuple):
    """A writer's filename read back: who wrote it, and on which try.

    `attempt` is the cell that is in the name and in no column. GitHub keeps the
    run id stable across a re-run, so without it a second attempt writes the
    path the first one took.
    """

    run_id: str
    attempt: int
    job: ServerJob
    shard: int


#: `<run_id>-<attempt>-<job>-<shard>`, before the suffix. The run id is spelled from the
#: contract's own pattern and the jobs from the enum, so neither is a second
#: list to keep in step. `re.ASCII` because a `\d` in a `str` pattern otherwise
#: takes another script's numerals, and `int` takes them too - the name would
#: then carry a digit no later glob matches.
_SEGMENT_NAME: Final = re.compile(
    rf"(?P<run_id>{RUN_ID_PATTERN[1:-1]})"
    r"-(?P<attempt>[0-9]+)"
    rf"-(?P<job>{'|'.join(job.value for job in ServerJob)})"
    r"-(?P<shard>[0-9]{2})",
    re.ASCII,
)


#: What a committed trace was called before writes carried identity:
#: `<ordinal>-<shard>.jsonl`, where the ordinal is the run id's last segment
#: alone. A trace line carries `attributes, duration_ms, kind, name, parent_id,
#: span_id, started_at, trace_id` and no job and no attempt, so those two
#: elements are not recoverable and the bytes keep the name they were written
#: under.
#:
#: **Removal condition: it goes when the traces task's window has aged out
#: every file written before the migration.** That is self-clearing and needs no
#: later row - a trace is never folded, and the gardener's `traces` task deletes
#: whole files on that window.
PRE_IDENTITY_TRACE: Final = re.compile(r"[0-9]+-[0-9]{2}", re.ASCII)


def segment_name(*, run_id: str, attempt: int, job: ServerJob, shard: int, suffix: str) -> str:
    """The identity grammar, spelled once, so two trees cannot spell it two ways.

    `suffix` is the tree's own format, and the caller names it: a committed
    trace is JSON lines. One spelling of identity across every tree is worth
    more than one grammar per format: a second speller is a second grammar, and
    a reader that knew only one would walk past the other tree's files without
    saying so.
    """
    return f"{run_id}-{attempt}-{job.value}-{shard:02d}{suffix}"


def parse_segment_name(path: Path, *, suffix: str) -> SegmentName:
    """A writer's filename read back, or a refusal naming the file.

    A name this cannot place is not skipped. A day directory holds one kind of
    file written by one kind of writer, so a name outside the grammar means
    something else is writing there - and a walk that passed over it would leave
    those rows in the tree unread and unmentioned, which is how a ledger starts
    losing rows with nobody noticing.

    `suffix` is the tree's own, for `segment_name`'s reason.
    """
    match = _SEGMENT_NAME.fullmatch(path.stem) if path.suffix == suffix else None
    if match is None:
        raise ValueError(
            f"{path.name} is not a writer's name. A writer's file is "
            f"<run_id>-<attempt>-<job>-<shard>{suffix}, and a file inside a day "
            f"directory under {STATE_DIRNAME}/ that is not one was written by "
            "something nobody here declared."
        )
    return SegmentName(
        run_id=match["run_id"],
        attempt=int(match["attempt"]),
        job=ServerJob(match["job"]),
        shard=int(match["shard"]),
    )
