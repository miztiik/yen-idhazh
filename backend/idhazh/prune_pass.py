"""What did one prune pass take, and where does the next one start?

`Pass` is the record every prune hands back: the operator's prune of a ledger's
days (`door_prune.take_days`) and the gardener's walk over a collection both end
in one, so a pass is read, reported and resumed the same way whichever walked.
`PruneInterruptedError` is how either says it stopped part way: it carries the
record so far rather than a bare message.
"""

from __future__ import annotations

from dataclasses import dataclass

from idhazh.contracts.collection_prune import Recovery, StopReason
from idhazh.contracts.gardener_events import PeriodsTaken, TaskOutcome
from idhazh.contracts.gardener_fault import GardenerFault


@dataclass(frozen=True, slots=True)
class Pass:
    """What one pass saw, took, and left for the next one.

    `taken` is the ids in the order they went, and it is the same list on both
    sides of `dry_run` - named as the pass walks, so the list a dry run prints is
    the list a live pass removes, member for member. That list is the deliverable
    of a dry run, which is why a count would not do.

    `written` is the files the pass wrote, or would have written on a dry run,
    as repository-relative POSIX paths. A pass that only deletes writes nothing,
    so `take` always leaves it empty; a task that writes a file of its own fills
    it, and the runner holds every path in it to what the task owns.

    `appended` is the raw report files a task filed through the ledger door into
    a ledger its declaration `appends_to`, on a dry run too. They are held to
    that ledger's wake-day folder rather than to what the task owns, and they land
    whatever `dry_run` says, because a report is what a dry run is for. A task
    that writes a non-report row through `appends_to` names it in `written`; dry
    run reports that path without landing it.

    `handled_through` is the newest UTC day through which every member was
    handled, by this pass or the ones before it, on a pass that walked from a
    mark. It is None on every other pass.

    `fault` is why the pass stopped when a fault stopped it: `raised` or
    `manual-action` on a failed pass, a retryable word on a deferred one, and
    None on a pass that ran out or met its ceiling. `recovered` is every fault
    it recorded instead of stopping, in the order it met them: a member its
    collection would not delete, or a period a compaction rebuilt, moved aside
    or recorded lost.

    `idle_outcome` is the word for a pass that found nothing to do, which only
    the pass can choose: nothing has reached its line yet, the ledger holds
    nothing, or a range a person named holds nothing that may be taken.
    `pages_read` is how many pages its listing read, or None for a listing with
    no pages. `periods` is what a compaction did, period by period, and None
    for every other pass.
    """

    collection: str
    since: str | None
    until: str | None
    #: The most one pass may take. None is no ceiling at all, and 0 is a survey.
    ceiling: int | None
    dry_run: bool
    seen: int
    selected: int
    taken: tuple[str, ...]
    written: tuple[str, ...]
    bytes_freed: int
    stopped_because: StopReason
    resume_from: str | None
    appended: tuple[str, ...] = ()
    handled_through: str | None = None
    fault: GardenerFault | None = None
    recovered: tuple[Recovery, ...] = ()
    idle_outcome: TaskOutcome = TaskOutcome.NOT_DUE
    pages_read: int | None = None
    periods: PeriodsTaken | None = None

    @property
    def changed(self) -> bool:
        return bool(self.taken) and not self.dry_run

    @property
    def more_to_do(self) -> bool:
        """Whether running this again would take anything else.

        Read off why the pass stopped rather than off the resume point: a pass
        that failed before it could name a member has no resume point and still
        has everything left to do.
        """
        return self.stopped_because is not StopReason.EXHAUSTED


class PruneInterruptedError(Exception):
    """A pass stopped part way. `so_far` says what it had already taken, and why it stopped.

    Raised rather than returned, because a stopped pass is not a clean one and
    swallowing it would report a clean pass over a collection this could not
    touch. Carried rather than bare, because the caller still has to know that
    members 1 to N are gone and which one to retry - an exception with no record
    would leave an operator unable to answer either. `so_far` carries the
    classified cause in `fault`, so a code defect is never read as an outage.
    A dry run deleted none of the members it named, and its message says so.

    A delete is not the only thing that fails. The listing can raise part way
    through a walk and `describe` can raise on one member, and either can happen
    after some members are already gone - so both are carried the same way.
    """

    def __init__(self, so_far: Pass) -> None:
        where = (
            f"the next pass resumes at {so_far.resume_from}"
            if so_far.resume_from is not None
            else "the next pass starts again from the oldest member the window holds"
        )
        how = "failed" if so_far.stopped_because is StopReason.FAILED else "was deferred"
        cause = "" if so_far.fault is None else f" ({so_far.fault.value})"
        kept = "It was a dry run, so none was deleted" if so_far.dry_run else "Those are gone"
        super().__init__(
            f"{so_far.collection}: the pass {how}{cause} after {len(so_far.taken)} members. "
            f"{kept}; {where}"
        )
        self.so_far = so_far
