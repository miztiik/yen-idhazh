"""Replay Judge bound advice from named saved attempts without writing state."""

from __future__ import annotations

import argparse
import json
import logging
from dataclasses import asdict
from pathlib import Path

from idhazh.content_similarity_judge import settings
from idhazh.content_similarity_judge.evaluation_events import configure_logging
from idhazh.content_similarity_judge.replay_threshold_advice import (
    ReplayAttempt,
    read_saved_reviews,
    replay_saved_reviews,
)


def main(argv: list[str] | None = None) -> int:
    """Validate the named inputs and print one comparison, including holds."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-root", type=Path, required=True, help="Frozen state/ tree")
    parser.add_argument("--config-dir", type=Path, required=True)
    parser.add_argument(
        "--review", nargs=3, action="append", required=True,
        metavar=("DIGEST_UTC", "RUN", "ATTEMPT"),
        help="Repeat the exact digest, Council run and attempt in UTC order",
    )
    parser.add_argument(
        "--legacy-upper-reference", type=float, required=True,
        help="Replay score for legacy rows with no recorded Assembly merge floor",
    )
    args = parser.parse_args(argv)
    try:
        config = settings.load(args.config_dir)
        attempts = [ReplayAttempt(day, run, int(attempt)) for day, run, attempt in args.review]
        saved = read_saved_reviews(args.state_root, attempts)
        result = replay_saved_reviews(
            saved, config=config, legacy_upper_reference=args.legacy_upper_reference,
        )
    except OSError as error:
        parser.exit(2, f"replay could not open a required input: {type(error).__name__}\n")
    except ValueError as error:
        parser.exit(2, f"replay refused: {error}\n")
    print(json.dumps(asdict(result), indent=2, allow_nan=False))
    return 0


if __name__ == "__main__":
    configure_logging(logging.getLogger())
    raise SystemExit(main())
