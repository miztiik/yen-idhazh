"""What does a run do when a step that no summary needs raises?

It drops that step, says why once, and goes on without that step's output. A day
that loses its search vectors still publishes, and so do summaries that lose
their article tags: nothing a reader came for depends on either.

The edge catches any `Exception`, never a list of expected types. A list is a
guess about the next release of a library, and the release after it raises
something the list does not name and fails the day. `BaseException` is not
caught, so an interrupt still stops the run.

A library's message can carry text the run fetched, so the record holds the
exception's type and the deepest place in this package it passed through, never
the message (Guardrail #11). The step then stays dropped for the process: a
service that is down would otherwise cost one timeout for every article of a
shard (Guardrail #2).

A check of our own on what the step returned - a width, a count - is not inside
the edge. It guards what is committed, and it still fails.
"""

from __future__ import annotations

import importlib.metadata
import logging
import sys
from collections.abc import Callable
from typing import Final

from idhazh.event_lines import cause_of, escaped_data, escaped_property

LOG: Final = logging.getLogger("idhazh")
_ABSENT: Final = "absent"


class OptionalStep:
    """One step whose failure costs its own output and nothing else.

    `distributions` names the installed packages the step's call uses, so the one
    record says which versions were running. They are read from the package
    metadata and not from the traceback: when a library lacks an attribute the
    only frame in the traceback is ours.
    """

    def __init__(self, name: str, *, distributions: tuple[str, ...] = ()) -> None:
        self.name = name
        self.distributions = distributions
        self._dropped = False

    @property
    def dropped(self) -> bool:
        """True once a call of this step has raised, for the rest of the process."""
        return self._dropped

    def attempt[T, U](self, call: Callable[[], T], *, otherwise: U) -> T | U:
        """The call's answer, or `otherwise` when the step is dropped or the call raises."""
        if self._dropped:
            return otherwise
        try:
            return call()
        except Exception as failure:
            self._dropped = True
            self._record(failure)
            return otherwise

    def _record(self, failure: Exception) -> None:
        cause = cause_of(failure)
        where = "" if cause.where is None else f" at {cause.where}"
        versions = ", ".join(f"{name}={_version_of(name)}" for name in self.distributions)
        used = f" ({versions})" if versions else ""
        said = f"{self.name} dropped, and the run goes on without it: {cause.error}{where}{used}"
        LOG.warning("%s", said)
        title = escaped_property(f"{self.name} dropped")
        print(f"::warning title={title}::{escaped_data(said)}", file=sys.stderr)


def _version_of(distribution: str) -> str:
    try:
        return importlib.metadata.version(distribution)
    except importlib.metadata.PackageNotFoundError:
        return _ABSENT
