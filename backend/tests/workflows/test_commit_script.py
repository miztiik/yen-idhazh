"""Check the retry configuration still used by Python publication utilities."""

import json
from pathlib import Path

import pytest
from support.git_origin import write
from support.paths import CONFIG_DIR

from idhazh.contracts.base import ServerJob
from utilities.push_retry import PushRetry, load_retry


def test_the_production_backoff_grows_and_caps() -> None:
    retry = load_retry(CONFIG_DIR / "push-retry.json")
    assert [retry.backoff_seconds(n) for n in range(1, 8)] == [1, 2, 4, 8, 8, 8, 8]
    assert retry.deadline_for("work") == 120
    assert retry.deadline_for(ServerJob.ASSEMBLE) == 1800
    assert retry.deadline_for("a-new-job") == 300


@pytest.mark.parametrize(
    ("base", "ceiling", "after", "expected"),
    [
        (0.003, 0.024, 4, [0.003, 0.006, 0.012, 0.024, 0.024]),
        (0.003, 0.010, 4, [0.003, 0.006, 0.010, 0.010, 0.010]),
        (0.003, 0.024, 2, [0.003, 0.006, 0.012, 0.012, 0.012]),
    ],
)
def test_each_backoff_knob_changes_the_real_step(
    base: float, ceiling: float, after: int, expected: list[float]
) -> None:
    retry = PushRetry({"default": 300, "work": 120}, base, ceiling, after)
    assert [retry.backoff_seconds(n) for n in range(1, 6)] == pytest.approx(expected)
    assert retry.backoff_seconds(10**6) == pytest.approx(expected[-1])
    with pytest.raises(ValueError, match="failures"):
        retry.backoff_seconds(0)


@pytest.mark.parametrize(
    "key", ["deadline_seconds", "base_step_seconds", "ceiling_seconds", "ceiling_after"]
)
@pytest.mark.parametrize("invalid", [None, True, "1", 0, -1, float("inf"), float("nan")])
def test_invalid_or_missing_retry_knobs_are_refused_by_name(
    tmp_path: Path, key: str, invalid: object
) -> None:
    declared = json.loads((CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"))
    if invalid is None:
        del declared[key]
    else:
        declared[key] = invalid
    target = tmp_path / "retry.json"
    write(target, json.dumps(declared) + "\n")
    with pytest.raises(ValueError, match=key):
        load_retry(target)


@pytest.mark.parametrize("job", ["default", "work", ServerJob.ASSEMBLE])
@pytest.mark.parametrize("invalid", [None, True, "1", 0, -1, float("inf"), float("nan")])
def test_invalid_or_missing_job_deadlines_are_refused_by_name(
    tmp_path: Path, job: str, invalid: object
) -> None:
    declared = json.loads((CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"))
    if invalid is None and job == "default":
        del declared["deadline_seconds"][job]
    else:
        declared["deadline_seconds"][job] = invalid
    target = tmp_path / "retry.json"
    write(target, json.dumps(declared) + "\n")
    with pytest.raises(ValueError, match=f"deadline_seconds.{job}"):
        load_retry(target)


def test_fractional_deadlines_and_falling_backoff_are_checked(tmp_path: Path) -> None:
    declared = {
        "deadline_seconds": {"default": 0.05},
        "base_step_seconds": 0.003,
        "ceiling_seconds": 0.024,
        "ceiling_after": 4,
    }
    target = tmp_path / "retry.json"
    write(target, json.dumps(declared) + "\n")
    retry = load_retry(target)
    assert retry.deadline_for("plan") == 0.05
    assert retry.backoff_seconds(1) == 0.003
    declared["ceiling_seconds"] = 0.001
    write(target, json.dumps(declared) + "\n")
    with pytest.raises(ValueError, match="base_step_seconds"):
        load_retry(target)
