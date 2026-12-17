"""What a run does when a step that no summary needs raises."""

from __future__ import annotations

import logging

import pytest

from idhazh.run_optional_step import OptionalStep


def test_an_interrupt_is_not_a_failed_optional_step() -> None:
    """Only `Exception` is the step's to absorb; a run that cannot be stopped is worse than a day lost."""
    step = OptionalStep("anything")

    def interrupted() -> None:
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        step.attempt(interrupted, otherwise=None)

    assert not step.dropped


def test_a_distribution_that_is_not_installed_reads_as_absent_and_the_step_still_drops(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Recording why must never be what fails the run."""
    step = OptionalStep("anything", distributions=("no-such-distribution-is-installed",))
    asked = []

    def raises() -> None:
        asked.append(1)
        raise ValueError("a message that must not be logged")

    with caplog.at_level(logging.WARNING, logger="idhazh"):
        first = step.attempt(raises, otherwise="nothing")
        second = step.attempt(raises, otherwise="nothing")

    assert (first, second) == ("nothing", "nothing")
    assert asked == [1], "a dropped step is not called again"
    (said,) = [record.getMessage() for record in caplog.records]
    assert "no-such-distribution-is-installed=absent" in said
    assert "ValueError" in said
    assert "must not be logged" not in said
