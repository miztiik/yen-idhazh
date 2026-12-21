"""What every feed did, on every run.

One row per feed per run, filed through the ledger door under
`state/raw/feed-health/` and packed later under `state/compact/feed-health/`.
The Python plan stage filed it whether the run published or not, because the
days a source is worth measuring on are the days the run went badly; no job
files one now and the saved rows stay readable.

Two readers depend on it. The source-health view reads the recent tail to show
whether a feed has failed often enough to be rested - a rest that lives in the
record, never in `config/sources.json`, so nothing here edits a file a person
owns. The console band and the Voices failure panel read the same rows to show
which sources are healthy, which is the only way a reader can tell a quiet desk
from a broken one.

`FetchOutcome` lives here rather than in `idhazh.fetch` because it is now a
persisted vocabulary: it is a column in this ledger and a label on a published
page. `RobotsOutcome` is here for the same reason. Contracts are the bottom of
the dependency graph (CLAUDE.md section 4), so the shape a row records cannot
live in the module that produces it.
"""

from __future__ import annotations

import hashlib
from enum import StrEnum
from typing import Any, ClassVar, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    DateStamp,
    RunId,
    SchemaVersion,
    Sha256,
    Slug,
    Timestamp,
)
from idhazh.contracts.recorded_instant import RecordedInstant, definitely_after


def derive_endpoint_key(feed_url: str) -> str:
    """Which address a run asked, as one cell.

    The sha256 of the validated configured feed URL. It says what was asked
    without putting the address in a file the console reads, and it is what a
    later retirement is filed against - so a feed whose configured URL changes
    is a new endpoint with no inherited record.

    Unlike every other derived value here it cannot be rebuilt on read, because
    the row deliberately does not carry the URL. The writer derives it with this
    function and nothing else spells the arithmetic.
    """
    return hashlib.sha256(feed_url.encode("utf-8")).hexdigest()


class FetchOutcome(StrEnum):
    """Why one read of one address ended the way it did.

    Deliberately coarser than an HTTP status. What a later decision needs is
    whether the address is worth asking again, and 403 and 404 answer that the
    same way while 503 answers it differently.
    """

    OK = "ok"
    ROBOTS_DENIED = "robots_denied"
    BLOCKED = "blocked"
    PERMANENT = "permanent"
    TRANSIENT = "transient"
    # We did not ask - the feed was resting out a quarantine. A record, not a
    # measurement. It is written so a later run can tell "resting" apart from
    # "nobody has tried this feed yet", which is what lets a quarantine lift
    # itself instead of becoming a deletion nobody voted for.
    SKIPPED = "skipped"


class RobotsOutcome(StrEnum):
    """What `robots.txt` said about this address, as a decision and never a body.

    Three answers because three are actionable. A host that publishes no rules
    and a host whose rules allow us are the same permission, so they are one
    member; a refusal and a robots file we could not read are different, because
    the first is a publisher's stated policy and the second is our own failure
    to establish one. Neither of the last two says anything about whether the
    feed itself works, so neither is evidence about availability.
    """

    ALLOWED = "allowed"
    DENIED = "denied"
    # We could not establish permission - a 429, a 5xx, or a transport failure.
    # Unknown fails closed, so the target is not asked.
    UNREACHABLE = "unreachable"


#: Outcomes that count against a feed when quarantine is decided. A robots
#: refusal is not one of them: the source is working exactly as it asked to be
#: treated, and quarantining it would be us punishing a site for saying no.
FAILING_OUTCOMES: frozenset[FetchOutcome] = frozenset(
    {FetchOutcome.BLOCKED, FetchOutcome.PERMANENT, FetchOutcome.TRANSIENT}
)

#: Outcomes that carry no evidence about the address either way, so a streak of
#: failures runs straight through them. A rest is a choice of ours and a robots
#: result is a question about permission - neither one asked the feed whether it
#: still works, so neither may add a strike and neither may clear one. Clearing
#: on a refusal is the sharper error: it would let a dead address launder its
#: record every time the site said no.
#:
#: `ROBOTS_DENIED` covers both robots answers, because the retired Python fetcher
#: wrote it for a refusal and for a robots.txt it could not read. Which of the two
#: it was is in `robots_outcome`, and availability does not care.
PRESERVING_OUTCOMES: frozenset[FetchOutcome] = frozenset(
    {FetchOutcome.ROBOTS_DENIED, FetchOutcome.SKIPPED}
)


class FeedHealthRow(Contract):
    """One feed, one run, one row."""

    __schema_stem__: ClassVar[str] = "feed-health-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-10-24T20:04",
            change="Record curated publisher identity on new feed observations.",
            why="Feed history retains the identity known when the observation was made.",
        ),
        ChangelogEntry(
            version="2026-10-23T18:50",
            change="checked_at retains supplied millisecond precision beside legacy whole seconds.",
            why="Observation order must survive compaction without using a file clock.",
        ),
        ChangelogEntry(
            version="2026-09-02T20:00",
            change="endpoint_key, robots_outcome, robots_checked_at and robots_status added.",
            why="The record said what a feed answered and not which address was asked.",
        ),
        ChangelogEntry(
            version="2026-08-23T12:00",
            change="outcome gains `skipped`, for a run that held a quarantined feed back.",
            why="A quarantine that writes nothing can never lift itself.",
        ),
        ChangelogEntry(
            version="2026-08-23",
            change="Earlier changes are available in git history.",
            why="The contract changelog keeps its four newest changes and one history pointer.",
        ),
    )

    version: SchemaVersion = "2026-10-24T20:04"
    run_id: RunId
    date: DateStamp
    feed_id: Slug
    checked_at: RecordedInstant
    outcome: FetchOutcome
    status: int | None = Field(
        default=None,
        ge=100,
        le=599,
        description="The HTTP status, when the request got far enough to have one.",
    )
    items: int = Field(
        default=0,
        ge=0,
        description=(
            "Candidates the feed yielded. Zero with an ok outcome is its own kind of "
            "broken - a feed that parses to nothing is not a feed that is working."
        ),
    )
    detail: str | None = Field(
        default=None,
        max_length=200,
        description="Our own one-line reason. Never the response body (Guardrail #11).",
    )
    # Everything below here was appended on 2026-09-02 and is empty on every row
    # written before that. A column is appended and never filed by meaning: a
    # cell inserted in the middle shifts every historical value one place right
    # under a reader that maps by position.
    endpoint_key: Sha256 | None = Field(
        default=None,
        description=(
            "The sha256 of the configured feed URL this run asked, from "
            "derive_endpoint_key. It identifies the address rather than the feed, so a "
            "feed whose URL is edited starts a fresh record. Empty on a row written "
            "before the column existed."
        ),
    )
    robots_outcome: RobotsOutcome | None = Field(
        default=None,
        description=(
            "What robots.txt said about this address. Empty on a row written before "
            "the column existed, which is not the same fact as allowed."
        ),
    )
    robots_checked_at: Timestamp | None = Field(
        default=None,
        description="When permission was established, so a recheck cadence has a clock.",
    )
    robots_status: int | None = Field(
        default=None,
        ge=100,
        le=599,
        description="The status robots.txt itself answered with, when there was one.",
    )
    target_attempted: bool | None = Field(
        default=None,
        description=(
            "Did this run request the feed address itself? False for a run that stopped "
            "at robots.txt or rested the feed, so evidence about the feed can be told "
            "apart from evidence about permission. The cell is spelled True or False, "
            "as every other boolean cell under state/ is."
        ),
    )
    publisher_id: Slug | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_unversioned_publisher_identity(cls, value: Any) -> Any:
        if (
            isinstance(value, dict)
            and value.get("version", cls.schema_version()) != cls.schema_version()
            and value.get("publisher_id") is not None
        ):
            raise ValueError(
                "curated publisher identity requires its declared contract version"
            )
        return value

    @model_validator(mode="after")
    def _precision_matches_the_declared_shape(self) -> Self:
        if "." in self.checked_at and self.version < "2026-10-23T18:50":
            raise ValueError("legacy feed health records use whole-second checked_at")
        return self

    @property
    def attempted(self) -> bool:
        """Did we actually ask this run? A quarantined feed was not asked."""
        return self.outcome is not FetchOutcome.SKIPPED

    @property
    def answered(self) -> bool:
        """Did the address itself come back carrying entries?

        The one result that clears a streak, and the one that wins a repeat.
        `attempted` says we asked and `failing` says the answer counted against
        the feed; neither of them says the feed delivered, which is what coming
        back means.
        """
        return self.outcome is FetchOutcome.OK and self.items > 0

    @property
    def preserves(self) -> bool:
        """Does a streak of failures run through this row untouched?

        True for a rest and for a robots result. See `PRESERVING_OUTCOMES`.
        """
        return self.outcome in PRESERVING_OUTCOMES

    @property
    def failing(self) -> bool:
        """Did this read count against the feed?

        A successful read that parsed to no entries counts. The most common way
        a feed dies is not a 500 - it is a silent reshape that still returns 200.
        A robots refusal never counts, and neither does a run we skipped: the
        first is a site working as it asked to be treated, and the second is a
        question we did not ask.
        """
        if self.outcome is FetchOutcome.OK:
            return self.items == 0
        return self.outcome in FAILING_OUTCOMES

    @classmethod
    def csv_columns(cls) -> tuple[str, ...]:
        """One definition, so a writer and a reader cannot disagree about the shape."""
        return tuple(cls.model_fields)

    def csv_row(self) -> dict[str, str]:
        """Every cell a string. An absent optional is an empty cell, not the word None."""
        payload = self.model_dump(mode="json")
        return {name: "" if payload[name] is None else str(payload[name]) for name in payload}

    @classmethod
    def from_csv_row(cls, row: dict[str, str]) -> Self:
        """The inverse. An empty cell is an absent value, never the empty string.

        A missing cell is absent too, so a row written before a column existed
        reads with that column empty rather than raising.
        """
        payload: dict[str, Any] = {name: row.get(name, "") for name in cls.model_fields}
        for name in cls._absent_when_blank():
            if payload[name] == "":
                payload[name] = None
        return cls.model_validate(payload)

    @classmethod
    def _absent_when_blank(cls) -> tuple[str, ...]:
        """Every optional cell, derived rather than listed a second time.

        A field declared `default=None` is one this row can be missing. Reading
        that off the model means a column added later cannot be forgotten here
        and come back from the ledger as the string `""`.
        """
        return tuple(name for name, field in cls.model_fields.items() if field.default is None)


def supersedes(later: FeedHealthRow, kept: FeedHealthRow) -> bool:
    """Does `later` replace `kept` as this run's one result for this feed?

    One feed read once in one run is one event, so two rows under one
    `(run_id, feed_id)` are two accounts of the same event and one of them has
    to win. On the ledger door a re-run's file replaces its first try's whole,
    so two accounts meet here only when two writers that are not attempts at one
    work unit file one run's verdict.

    A read that carried entries wins, whichever row is newer. The attempt that
    got articles is the attempt that happened, and a later empty retry against
    an address that had just delivered describes the retry rather than the feed.
    Between two rows that agree on that, the later `checked_at` wins, because it
    saw the address last. A tie leaves the row already on record, which is the
    rule every other ledger here settles by.

    Both readers of this ledger run this: `discover.settled` before the strike
    count, and `settled` in `frontend/src/lib/feed-health.ts` before the console
    draws it. Two rules over one file is how a page contradicts the run that
    produced it.
    """
    if later.answered != kept.answered:
        return later.answered
    return definitely_after(later.checked_at, kept.checked_at)
