"""Caller-named telemetry month ranges are real and inclusive."""

from __future__ import annotations

from datetime import date

import pytest

from idhazh.month_partition import expired_months, months_between


def test_months_between_returns_the_named_calendar_months() -> None:
    assert months_between("2025-11", "2026-02") == [
        "2025-11",
        "2025-12",
        "2026-01",
        "2026-02",
    ]


def test_expired_months_are_a_fixed_window_before_the_retention_boundary() -> None:
    assert expired_months(date(2026, 10, 3), 14, 2) == ["2025-07", "2025-08"]


@pytest.mark.parametrize(
    ("first", "last"),
    [
        ("2026-13", "2026-13"),
        ("2026-01", "2025-12"),
        ("2026-1", "2026-02"),
    ],
)
def test_months_between_refuses_invalid_or_reversed_endpoints(first: str, last: str) -> None:
    with pytest.raises(ValueError):
        months_between(first, last)
