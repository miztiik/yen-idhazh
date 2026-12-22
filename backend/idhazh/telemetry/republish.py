"""Rebuild one published day's telemetry from its recorded payloads.

The operator supplies one UTC day. That date selects its saved `digest.json`
and `run.json`, which this reader hands to the telemetry dispatcher. It does
not rerun Work, assemble an edition, or open other days to find its inputs.
"""

from __future__ import annotations

from datetime import date as date_type
from pathlib import Path

from idhazh.config import Settings
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.run_manifest import RunManifest
from idhazh.day_partition import day_dir
from idhazh.month_partition import month_of
from idhazh.telemetry.publish.dispatch import Published, publish_all


def republish_day(
    *,
    state_root: Path,
    digest_root: Path,
    date: str,
    settings: Settings,
) -> Published:
    """Dispatch every projection again for one published day.

    The run identity comes off the manifest rather than off the clock. A day's
    last run is the one that wrote the payloads in the directory, so publishing
    against a fresh run id would file this under a run that never happened.
    """
    target = day_dir(digest_root, date)
    day = DigestDay.read(target / "digest.json")
    manifest = RunManifest.read(target / "run.json")
    return publish_all(
        state_root=state_root,
        digest_root=digest_root,
        date=date,
        month=month_of(date),
        today=date_type.fromisoformat(date),
        run_id=manifest.runs[-1].run_id,
        generated_at=day.generated_at,
        day=day,
        manifest=manifest,
        settings=settings,
        include_source_health=False,
    )
