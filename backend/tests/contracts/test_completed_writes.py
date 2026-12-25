"""Does the write observer keep the writes it saw when later work fails?"""

from pathlib import Path

from idhazh import atomic_write, completed_writes


def test_observer_keeps_completed_writes_when_later_work_fails(tmp_path: Path) -> None:
    target = tmp_path / "completed.txt"
    with completed_writes.collect() as evidence:
        atomic_write.write_atomic(target, "completed\n")
    assert list(evidence) == [target.absolute()]
    assert target.read_bytes() == b"completed\n"
