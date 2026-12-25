"""Route the `idhazh` operator command to the telemetry reader.

Digest Work, Record, publication and the Gardener run through their own
TypeScript entry points.
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from idhazh import config, crash_trace
from idhazh.ledger_registry import STATE_DIRNAME
from idhazh.telemetry import cli as telemetry_cli

STATE_ROOT: Path = config.REPO_ROOT / STATE_DIRNAME


def main(argv: Sequence[str] | None = None) -> int:
    crash_trace.install()
    words = list(sys.argv[1:]) if argv is None else list(argv)
    parser = argparse.ArgumentParser(prog="idhazh", description=__doc__)
    parser.add_argument("verb", choices=(telemetry_cli.VERB,), help="Read a finished run.")
    # Only the verb: the rest of the line is the telemetry parser's own.
    parser.parse_args(words[:1])
    return telemetry_cli.main(words[1:], state_root=STATE_ROOT)
