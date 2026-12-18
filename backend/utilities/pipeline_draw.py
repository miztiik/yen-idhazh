"""Which articles does this dispatch run, and what request does the planner read to plan them?

`pick` draws the addresses from `config/pipeline-tests.json` and writes the request
the feed planner's page-planning script reads (`services/feed-ingest-plan`): the
drawn pages in draw order, the shard count they are dealt to, and the run's execution
and commit. The script reads each page once, with the planner's own fetch, parse and
input-limit code, and writes the planner's selected-articles file. Every runner of
every test case hands that one file to `work` and `record`, so they all work the same
text.

A draw names its articles and ranks none: the position in the draw is the editorial
rank, every score is zero and no article has an age. A drawn page the script cannot
read fails its step, and a stale address is for whoever keeps the candidate list to
replace.

Nothing a page says passes through this program: the address, the headline and the
feed are the config's, and the request carries only those.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from idhazh import atomic_write
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from utilities.pipeline_test_case import UNNAMED_COMMIT

TESTS_FILE = Path("config/pipeline-tests.json")

#: Where `pick` writes the request the planner's page-planning script reads. The
#: workflow's plan step names the same path, because a workflow cannot import it.
GIVEN_PAGES_REQUEST_FILE = Path("backend/var/pipeline-tests/given-pages-request.json")


def _tests(config_root: Path) -> PipelineTestsConfig:
    return PipelineTestsConfig.from_json(
        (config_root / TESTS_FILE.name).read_text(encoding="utf-8")
    )


def pick(args: argparse.Namespace) -> int:
    tests = _tests(args.config_root)
    drawn = tests.draw(args.seed)
    request = {
        "execution": args.execution,
        "commit": args.commit,
        "shard_count": tests.shard_count(),
        "pages": [
            {"feed_id": page.source_id, "url": page.url, "title": page.title} for page in drawn
        ],
    }
    atomic_write.write_atomic(GIVEN_PAGES_REQUEST_FILE, json.dumps(request, indent=2))
    # The workflow appends stdout to the step's outputs, so only `key=value` lines go here.
    print(f"seed={args.seed}")
    print("addresses=" + " ".join(page.url for page in drawn))
    print("feeds=" + " ".join(page.source_id for page in drawn))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-root", type=Path, default=Path("config"))
    sub = parser.add_subparsers(dest="command", required=True)

    drawn = sub.add_parser(
        "pick", help="Draw the addresses for this run and write the planner's request for them."
    )
    drawn.add_argument("--seed", default=os.environ.get("GITHUB_RUN_ID", ""))
    drawn.add_argument("--execution", type=int, required=True)
    drawn.add_argument(
        "--commit",
        default=UNNAMED_COMMIT,
        help="the commit that produced the selection; workflow dispatches pass the real SHA",
    )

    return pick(parser.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
