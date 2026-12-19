"""Does the TypeScript search encoder write the vectors Python and the committed days hold?

**An operator tool, never a test.** It measures one machine: run it on the machine a decision is
about, alone, wrapped by the search encoder's task wrapper so the real route and its lease are the
ones the digest uses. From the repository root, with Bun, Node, the frontend's `npm ci` and the
text-encoder package installed (`bun run` needs its own delimiter first, hence the two):

    bun run services/text-encoder/src/run-search-encoder-task.ts -- --
    python backend/utilities/measure_encoder_parity.py --day 2026-12-18 --out reading.json
    (one command line: the wrapper's arguments, then the command it wraps)

Named inputs (CLAUDE.md Guardrail #12, so the cost is the size of the names): the UTC day, the
labelled queries and the six days they name, the dev split's articles and two boundary strings.
Three populations are compared: C, the committed bytes; P, Python re-encoded on this machine; and T,
the service through its route. P against C is the floor - the same code on another host at another
time - and T against P is the code difference, both over the same texts.

`--graph-level basic` runs the second phase (P6) against a service whose settings file names the
basic level; the measurement branch makes that edit and it is never merged.

**What it settles.** Whether, on this machine, T reads Python's token ids, makes Python's vectors
and publishes the corpus, labels and coherence Python does, each against its recorded baseline.
**What it does not settle.** Other CPU classes, the reader's WebAssembly kernels, or a later engine
release. Its recall is a lower bound for the reason `evals/retrieval.py` states.

Exit 0 when a reading was written, whether or not a threshold held: a figure wider than its
baseline is a finding for a person, and fails nothing. Exit 2 when the instrument could not
reproduce itself, because then no reading is worth reading.
"""

from __future__ import annotations

import argparse
import logging
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Final

from idhazh import config
from idhazh.config import REPO_ROOT
from utilities.describe_parity_run import STATISTICS, ParityRun
from utilities.encode_with_python_arm import python_versions
from utilities.encode_with_service_arm import read_service_identity
from utilities.judge_parity_readings import (
    DEFAULT_ANSWERS_LOST_ALLOWED,
    DEFAULT_COHERENCE_MINIMUM_ITEMS,
    DEFAULT_DIFFERING_VECTORS_SHARE_ALLOWED,
    DEFAULT_FLIPPED_DECISIONS_SHARE_ALLOWED,
    DEFAULT_ID_MISSES_ALLOWED,
    DEFAULT_STEPS_ALLOWED,
    Thresholds,
    Verdict,
)
from utilities.read_parity_inputs import read_parity_inputs
from utilities.record_parity_conditions import read_conditions
from utilities.run_parity_at_basic_level import BASIC, measure_at_basic_level
from utilities.run_parity_at_committed_level import measure_at_committed_level
from utilities.write_parity_reading import render_verdicts, write_reading

LOG: Final = logging.getLogger("idhazh.parity")
#: The caps the dropped-token distribution is read at: the plan's range, 128 to 512.
DEFAULT_REPORTED_CAPS: Final = (128, 160, 192, 224, 256, 320, 384, 448, 512)
#: An estimate: tokenizing about seven thousand texts takes seconds, so ten minutes means a fault.
DEFAULT_SUBPROCESS_TIMEOUT_SECONDS: Final = 600.0
#: Three passes show a pass's spread and give a median; the day's texts take seconds a pass.
DEFAULT_TIMING_PASSES: Final = 3


def _parse(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--root", type=Path, default=REPO_ROOT, help="Repository root.")
    parser.add_argument(
        "--inputs-root",
        type=Path,
        default=None,
        help="Tree holding the labelled queries and the reference dataset; --root when omitted.",
    )
    parser.add_argument("--day", required=True, help="The named closed UTC day, YYYY-MM-DD.")
    parser.add_argument("--out", type=Path, required=True, help="Where to write the JSON reading.")
    parser.add_argument(
        "--graph-level",
        choices=("all", BASIC),
        default="all",
        help="Level the running service must report: all is the committed reading, basic is P6.",
    )
    parser.add_argument("--reported-cap", type=int, action="append", dest="caps")
    parser.add_argument(
        "--statistic",
        action="append",
        choices=STATISTICS,
        dest="statistics",
        help="A statistic of Table P to read (repeat); all when omitted. P6 is --graph-level basic",
    )
    parser.add_argument(
        "--subprocess-timeout-seconds", type=float, default=DEFAULT_SUBPROCESS_TIMEOUT_SECONDS
    )
    parser.add_argument(
        "--timing-passes",
        type=int,
        default=DEFAULT_TIMING_PASSES,
        help="Encodes of the named day's texts the speed comparison takes a median over.",
    )
    thresholds = parser.add_argument_group("thresholds (Table P estimates the user may overrule)")
    thresholds.add_argument("--id-misses-allowed", type=int, default=DEFAULT_ID_MISSES_ALLOWED)
    thresholds.add_argument("--steps-allowed", type=int, default=DEFAULT_STEPS_ALLOWED)
    thresholds.add_argument(
        "--differing-vectors-share-allowed",
        type=float,
        default=DEFAULT_DIFFERING_VECTORS_SHARE_ALLOWED,
    )
    thresholds.add_argument(
        "--answers-lost-allowed", type=int, default=DEFAULT_ANSWERS_LOST_ALLOWED
    )
    thresholds.add_argument(
        "--flipped-decisions-share-allowed",
        type=float,
        default=DEFAULT_FLIPPED_DECISIONS_SHARE_ALLOWED,
    )
    thresholds.add_argument(
        "--coherence-minimum-items", type=int, default=DEFAULT_COHERENCE_MINIMUM_ITEMS
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    args = _parse(argv)
    root = args.root.resolve()
    identity = read_service_identity()
    if identity["graph_optimization_level"] != args.graph_level:
        raise SystemExit(
            f"the running service reports graph level {identity['graph_optimization_level']!r} "
            f"but --graph-level is {args.graph_level!r}; edit the settings or the flag"
        )
    settings = config.load(root / "config")
    thresholds = Thresholds(
        id_misses_allowed=args.id_misses_allowed,
        steps_allowed=args.steps_allowed,
        differing_vectors_share_allowed=args.differing_vectors_share_allowed,
        answers_lost_allowed=args.answers_lost_allowed,
        flipped_decisions_share_allowed=args.flipped_decisions_share_allowed,
        coherence_minimum_items=args.coherence_minimum_items,
    )
    run = ParityRun(
        root=root,
        settings=settings,
        inputs=read_parity_inputs(
            root,
            (args.inputs_root or root).resolve(),
            args.day,
            min_readable_letter_share=settings.app.assist.min_readable_letter_share,
        ),
        thresholds=thresholds,
        statistics=frozenset(args.statistics or STATISTICS),
        reported_caps=tuple(args.caps or DEFAULT_REPORTED_CAPS),
        subprocess_timeout_seconds=args.subprocess_timeout_seconds,
        timing_passes=args.timing_passes,
    )
    measured = (
        measure_at_basic_level(run)
        if args.graph_level == BASIC
        else measure_at_committed_level(run)
    )
    verdicts: list[Verdict] = measured["verdicts"]
    write_reading(
        args.out,
        {
            "day": args.day,
            "graph_level": args.graph_level,
            "conditions": read_conditions(
                python_versions=python_versions(),
                service_identity=identity,
                reader_runtimes=measured.get("reader_runtimes", {}),
            ),
            "thresholds": thresholds,
            "inputs": {
                "day_items": len(run.inputs.day.items),
                "day_items_earning_a_vector": len(run.inputs.day.earning),
                "day_committed_vectors": len(run.inputs.day.committed),
                "day_eval_rows": len(run.inputs.eval_rows),
                "retrieval_days": [day.date for day in run.inputs.retrieval_days],
                "retrieval_items": sum(len(day.items) for day in run.inputs.retrieval_days),
                "labelled_queries": len(run.inputs.queries),
                "dev_articles": len(run.inputs.dev_articles),
            },
            **measured,
        },
    )
    print(render_verdicts(verdicts))
    oracle = [verdict for verdict in verdicts if verdict.statistic == "Oracle"]
    return 2 if any(verdict.holds is False for verdict in oracle) else 0


if __name__ == "__main__":
    sys.exit(main())
