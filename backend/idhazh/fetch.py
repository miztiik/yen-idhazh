"""What one read of one address can end in, as older rows record it and the census decodes it.

The Python page fetcher is retired. The feed planner reads every page with its own
transport and target checks, so nothing in Python opens a socket for an article or reads
a robots file. This module keeps only the vocabulary other code still imports: the result
extraction reads, the timing cells and robots refusals that rows written before the
retirement carry, and the reasons those rows were blocked. Without them those rows stop
being readable and `telemetry` stops typing their failures
(`docs/architecture/sources/trust-boundary.md`).
"""

from __future__ import annotations

from dataclasses import dataclass, fields
from typing import Final

from idhazh.contracts.feed_health import FetchOutcome, RobotsOutcome

#: Why a target was not asked for, written once. `telemetry` reads these back to
#: type the failure, so a reworded reason cannot quietly become an untyped one.
ROBOTS_REFUSALS: Final[dict[RobotsOutcome, str]] = {
    RobotsOutcome.DENIED: "robots.txt disallows this path",
    RobotsOutcome.UNREACHABLE: "robots.txt could not be reached",
}

_RETRYABLE_STATUS: Final[frozenset[int]] = frozenset({408, 425, 429, 500, 502, 503, 504})


@dataclass(frozen=True, slots=True)
class FetchTimings:
    """Where one read's milliseconds went, under the census row's own names.

    **The field names ARE `ItemHealthRow`'s column names and this shape mints
    none of its own**, so a cell called one thing here and another in the ledger
    is a drift that cannot start. `ItemRecorder.note` refuses a key no column
    declares, which is what turns a typo into a failure rather than a cell
    nobody reads.

    Every field is nullable because a reading that was never taken is not a
    zero. Nothing in Python takes these readings now: rows written while the
    Python fetcher ran carry them, and the names stay so those rows stay readable.
    """

    #: DNS, TCP and - on https - the TLS handshake, before a byte of the answer.
    fetch_connect_ms: int | None = None
    #: From the end of the handshake to the first byte of the response.
    fetch_ttfb_ms: int | None = None
    #: What establishing permission cost the read.
    robots_ms: int | None = None
    #: How many attempts the address needed beyond the first.
    retry_count: int | None = None
    #: Everything before the attempt that produced the result - the failed
    #: attempts and the backoff between them.
    retry_total_ms: int | None = None

    def cells(self) -> dict[str, int | None]:
        """These numbers as census cells, ready for `ItemRecorder.note`."""
        return {declared.name: getattr(self, declared.name) for declared in fields(self)}


@dataclass(frozen=True, slots=True)
class FetchResult:
    outcome: FetchOutcome
    status: int | None = None
    body: bytes = b""
    detail: str | None = None
    body_truncated: bool = False
    #: The permission the read was made under, as a value rather than a
    #: sentence. `None` on a result nobody established permission for.
    robots: RobotsOutcome | None = None
    #: Where the read's time went. Empty on a result that reached no socket.
    timings: FetchTimings = FetchTimings()

    @property
    def ok(self) -> bool:
        return self.outcome is FetchOutcome.OK


#: Every reason an address was refused outright, as the retired fetcher wrote it into
#: a row's `detail`. `telemetry` types the failure from this set, so a reworded
#: reason cannot quietly become an untyped one.
BLOCKED_REASONS: Final[frozenset[str]] = frozenset(
    {
        "no host in address",
        "port is not a number",
        "address is not valid",
        "address resolves inward",
        "address is not on the public internet",
    }
)


def classify_status(status: int) -> FetchOutcome:
    """A 404 is an answer; a 503 is a request to come back.

    Retrying a permanent failure burns the budget the transient ones need, and
    on a shared runner that budget is wall-clock the whole matrix is waiting on.
    """
    if 200 <= status < 300:
        return FetchOutcome.OK
    if status in _RETRYABLE_STATUS:
        return FetchOutcome.TRANSIENT
    return FetchOutcome.PERMANENT
