"""What did one prune pass take, and where does the next one start?

`Pass` is the record the operator's prune of a ledger's days hands back
(`door_prune.take_days`). `PruneInterruptedError` is how a pass says it stopped
part way: it carries the record so far rather than a bare message.
"""

from __future__ import annotations

from dataclasses import dataclass

from idhazh.contracts.collection_prune import StopReason


@dataclass(frozen=True, slots=True)
class Pass:
    """What one pass saw, took, and left for the next one.

    `taken` is the files deleted, in the order they went, and it is the same list
    on both sides of `dry_run` - named before anything changes, so the list a dry
    run prints is the list a live pass removes, member for member. That list is
    the deliverable of a dry run, which is why a count would not do. `written` is
    the files the pass rewrote, or would rewrite on a dry run. Both are
    repository-relative POSIX paths.
    """

    collection: str
    dry_run: bool
    seen: int
    selected: int
    taken: tuple[str, ...]
    written: tuple[str, ...]
    bytes_freed: int
    stopped_because: StopReason
    resume_from: str | None


class PruneInterruptedError(Exception):
    """A pass stopped part way. `so_far` says what it had already changed.

    Raised rather than returned, because a stopped pass is not a clean one and
    swallowing it would report a clean pass over days this could not take.
    Carried rather than bare, because the caller still has to know which files
    are gone and which day to resume at - an exception with no record would leave
    an operator unable to answer either. The error that stopped the pass is its
    cause.
    """

    def __init__(self, so_far: Pass) -> None:
        super().__init__(
            f"{so_far.collection}: the pass failed after {len(so_far.taken)} files. "
            f"Those are gone; the next pass resumes at {so_far.resume_from}"
        )
        self.so_far = so_far
