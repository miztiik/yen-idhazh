"""Can the judge distinguish no CPU throttling from a missing cgroup reading?"""

import pytest

from idhazh.telemetry.cpu_throttle import parse_cpu_stat


def test_deltas_require_the_same_cgroup_and_two_monotone_counters() -> None:
    shared = (1, 21)
    start = parse_cpu_stat("usage_usec 31\nnr_throttled 7\nthrottled_usec 30\n", source=shared)
    end = parse_cpu_stat("usage_usec 49\nnr_throttled 9\nthrottled_usec 125\n", source=shared)
    other = parse_cpu_stat("nr_throttled 9\nthrottled_usec 125\n", source=(1, 22))
    assert start is not None and end is not None and other is not None
    assert end.since(start) == (2, 95)
    assert end.since(end) == (0, 0)
    assert end.since(None) == other.since(start) == start.since(end) == (None, None)
    assert parse_cpu_stat("usage_usec 51\nnr_throttled 9\n", source=shared) is None
    with pytest.raises(ValueError, match="nr_throttled"):
        parse_cpu_stat("nr_throttled bad\nthrottled_usec 125\n", source=shared)
