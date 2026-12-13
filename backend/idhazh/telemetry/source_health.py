"""What the saved health record says about an address and a feed, decided from events alone.

Two facts are folded here, for the source-health view `telemetry.publish.source_health`
publishes. **Permission** is what a site's own `robots.txt` last said about an
address. **Reliability** is how often a feed's reads carried entries; it scores a
feed on the page and stops no request. They have different units, so no one
number covers both.

Both are folds over rows an earlier run committed. Nothing opens a socket,
nothing reads a clock and nothing edits `config/sources.json`.

**A row that cannot say which address it asked is invisible to the permission
fold.** `endpoint_key` was appended to the health row on 2026-09-02 and
deliberately left empty on every row written before it, because the configured
URL may have moved since. A guessed address would put another address's answer
on record, so an unkeyed row carries no evidence about any endpoint.

`discover.settled` is the neighbour of this fold and it runs it rather than
restating it - the console and this fold have to agree about what a feed did,
and two reductions over one file is how they stop agreeing.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from idhazh.contracts.feed_health import FeedHealthRow, RobotsOutcome
from idhazh.discover import settled
from idhazh.health_order import latest_observations


@dataclass(frozen=True, slots=True)
class EndpointRecord:
    """What the committed events say about one address."""

    endpoint_key: str
    permission: RobotsOutcome | None
    """The newest robots answer on record. `None` when no run has recorded one."""
    permission_known: bool = True
    """False when overlapping observations disagree about the latest permission."""


def endpoint_records(history: Iterable[FeedHealthRow]) -> dict[str, EndpointRecord]:
    """Fold the committed health rows into one record per address.

    `history` is oldest run first, which is what `ledger.load_health_history` returns.
    It is settled first, so two accounts of one run count once.

    Permission is simply the newest answer on record. A rest and a plain failure
    carry no robots answer, so neither disturbs it.
    """
    grouped: dict[str, list[FeedHealthRow]] = {}
    for row in settled(history):
        key = row.endpoint_key
        if key is None:
            continue
        grouped.setdefault(key, []).append(row)
    records: dict[str, EndpointRecord] = {}
    for key, rows in grouped.items():
        permissions = {
            row.robots_outcome
            for row in latest_observations([row for row in rows if row.robots_outcome is not None])
        }
        permission_known = len(permissions) <= 1
        permission = next(iter(permissions), None) if permission_known else None
        records[key] = EndpointRecord(
            endpoint_key=key, permission=permission, permission_known=permission_known
        )
    return records


def feed_reliability(rows: Iterable[FeedHealthRow], *, floor: float) -> float:
    """How often one feed's reads carried entries, over the rows given.

    Evidence-bearing is every read that did not preserve the streak, so a rest
    and a robots answer are set aside - neither asked the feed whether it works.
    Everything else counts: a read that came back with entries, a read that
    parsed to nothing, and an address we could not reach. Productive is the read
    that came back with entries. The reliability is productive over
    evidence-bearing, clamped so it never rises above 1.0 and never falls below
    `floor`. A feed with no evidence-bearing read in the window scores 1.0 -
    unknown is not the same as bad, and a rested or politely-refused feed is not
    penalised for being asked to wait.
    """
    evidence = [row for row in rows if not row.preserves]
    if not evidence:
        return 1.0
    productive = sum(1 for row in evidence if row.answered)
    return max(floor, min(1.0, productive / len(evidence)))
