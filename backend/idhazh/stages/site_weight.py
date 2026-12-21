"""Measure the built bundle against the alarm point and the Pages cap.

One stage, one module. `idhazh.cli` chooses which stage runs and holds no stage
body of its own (CLAUDE.md section 1a, "A router is the sharpest case").
"""

from __future__ import annotations

from pathlib import Path

from idhazh import (
    site_weight,
)
from idhazh.build_publication import record_build_inventory
from idhazh.contracts.knobs.retention import RetentionConfig
from idhazh.stages.common import LOG


def _report_site_growth(
    size: site_weight.SiteSize,
) -> None:
    """Report the measured directory split and bytes per published item."""
    named = site_weight.heaviest_directories(size, limit=6)
    if named:
        LOG.info(
            "site-weight by directory: %s",
            ", ".join(f"{name} {count / site_weight.BYTES_PER_MB:.1f} MB" for name, count in named),
        )

    if size.published_items <= 0:
        LOG.info(
            "site-weight bytes per published item: unknown - "
            "%s published items in the measured tree",
            size.published_items,
        )
        return

    LOG.info(
        "site-weight: %.0f B per published item over %s items",
        size.bytes_per_published_item,
        size.published_items,
    )


def stage_site_weight(
    tree: Path,
    config: RetentionConfig,
) -> int:
    """Measure the built bundle against the alarm point and the Pages cap.

    `tree` is the directory the Pages deploy uploads, and it only exists after
    the site is built - so this runs as its own step after `npm run build`, in
    every job that builds. It is deliberately not part of `assemble`: that stage
    runs before the build and can only see the committed payloads, which are a
    different tree eighteen times smaller.

    There is no default tree. A default is how this pointed at the wrong one.

    The step writes the tree's inventory itself, then reads it. It is the only
    reader, and writing it here keeps backend Python out of the site build, which
    the Pages deploy runs with Node alone.

    The cap comes from `retention.pages_hard_cap_mb` and not from a flag. A flag
    is a per-invocation override, which is the one shape a ceiling must not have -
    the job that is about to breach it is the job that would pass the flag. The
    config field is bounded, so the only edit that reaches this line is one that
    makes the gate stricter.

    Three outcomes: an empty tree fails, because a measurement of nothing reads
    exactly like a site inside budget; over the cap fails, because those bytes
    cannot be published; over the alarm point reports and passes, because they
    still can. Both passing outcomes report the directory split and average
    bytes per published item, without treating a batch size as a daily rate.
    """
    cap_mb = config.pages_hard_cap_mb
    record_build_inventory(tree)
    size = site_weight.measure(tree)
    if size.files == 0:
        LOG.error(
            "site-weight measured 0 files under %s - build the site first. "
            "A measurement of nothing passes every ceiling",
            tree.as_posix(),
        )
        return 1

    breach = site_weight.cap_breach(size, cap_mb=cap_mb)
    if breach is not None:
        LOG.error("%s", breach)
        return 1

    LOG.info(
        "site-weight %s: %.1f MB in %s files, %.0f MB left to the %s MB Pages cap",
        tree.as_posix(),
        size.megabytes,
        size.files,
        site_weight.headroom_mb(size, cap_mb=cap_mb),
        cap_mb,
    )
    _report_site_growth(size)

    alarm = site_weight.budget_alarm(size, config)
    if alarm is not None:
        # An Actions workflow command, so the line lands on the run's summary
        # rather than three thousand lines into a log nobody opens. Outside
        # Actions it is one more printed line and costs nothing.
        print(f"::warning title=Published site approaching the Pages cap::{alarm}")
        LOG.warning("%s", alarm)
    return 0
