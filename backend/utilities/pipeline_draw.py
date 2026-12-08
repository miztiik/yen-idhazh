"""Which articles does this dispatch run, and what plan do they make?"""

from __future__ import annotations

import argparse
import os
from datetime import UTC, datetime
from pathlib import Path

from idhazh import assemble, atomic_write, config, discover
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.stages.plan import derive_fixed_item_ids

PLAN_FILE = Path("backend/var/pipeline-tests/plan.json")
TESTS_FILE = Path("config/pipeline-tests.json")


def _tests(config_root: Path) -> PipelineTestsConfig:
    return PipelineTestsConfig.from_json(
        (config_root / TESTS_FILE.name).read_text(encoding="utf-8")
    )


def pick(args: argparse.Namespace) -> int:
    drawn = _tests(args.config_root).draw(args.seed)
    print(f"seed={args.seed}")
    print("addresses=" + " ".join(candidate.url for candidate in drawn))
    print("feeds=" + " ".join(candidate.source_id for candidate in drawn))
    return 0


def plan(args: argparse.Namespace) -> int:
    settings = config.load(args.config_root)
    feeds = {
        feed.id: feed for feed in settings.sources.feeds
        if feed.status is LifecycleStatus.ACTIVE
    }
    # These addresses fell out of their feeds' windows long ago, so the headline
    # comes off the list - a missing one raises here rather than degrading later.
    tests = _tests(args.config_root)
    candidates = {candidate.url: candidate for candidate in tests.candidates}
    date = datetime.now(UTC).strftime("%Y-%m-%d")

    named = []
    for address, source_id in zip(args.addresses.split(), args.feeds.split(), strict=True):
        candidate = candidates.get(address)
        feed = feeds.get(source_id)
        if candidate is None or candidate.source_id != source_id or feed is None:
            raise ValueError("a draw requires the named article and its active catalog feed")
        canonical = discover.canonicalise(address)
        named.append((canonical, derive_url_key(canonical), feed, candidate.title))
    ids = derive_fixed_item_ids(
        [key for _, key, _, _ in named],
        maximum=len(tests.candidates),
        timeout=settings.app.extract.request_timeout_seconds,
    )
    items = [
        PlannedItem(
            item_id=item_id,
            url_key=key,
            canonical_url=canonical,
            source_id=feed.id,
            tier=feed.tier,
            title=title,
            rank_score=0.0,
        )
        for (canonical, key, feed, title), item_id in zip(named, ids, strict=True)
    ]

    written = RunPlan(
        version=RunPlan.schema_version(),
        date=date,
        run_id=f"{date}-{args.execution}",
        generated_at=assemble.utc_now(),
        fixed_input=True,
        items=items,
    )
    PLAN_FILE.parent.mkdir(parents=True, exist_ok=True)
    atomic_write.write_atomic(PLAN_FILE, written.to_json())
    print(f"date={date}")
    print("item_ids=" + " ".join(item.item_id for item in written.items))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-root", type=Path, default=Path("config"))
    sub = parser.add_subparsers(dest="command", required=True)

    drawn = sub.add_parser("pick", help="Draw the addresses for this run.")
    drawn.add_argument("--seed", default=os.environ.get("GITHUB_RUN_ID", ""))

    made = sub.add_parser("plan", help="Write the run plan the test cases all share.")
    made.add_argument("--addresses", required=True)
    made.add_argument("--feeds", required=True)
    made.add_argument("--execution", required=True)

    args = parser.parse_args(argv)
    return pick(args) if args.command == "pick" else plan(args)


if __name__ == "__main__":
    raise SystemExit(main())
