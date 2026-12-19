"""Does the TypeScript search encoder still write the vectors the committed days hold?

**An operator tool, never a test.** It measures one machine: run it on the machine a decision is
about, alone, wrapped by the search encoder's task wrapper so the real route and its lease are the
ones the digest uses. From the repository root, with Python's `[dev]` install (the instrument needs
numpy, which a base install no longer carries), Bun, Node, the frontend's `npm ci` and the
text-encoder package installed (`bun run` needs its own delimiter first, hence the two):

    bun run services/text-encoder/src/run-search-encoder-task.ts -- --
    python backend/utilities/measure_encoder_parity.py --day <closed UTC day> --out reading.json
    (one command line: the wrapper's arguments, then the command it wraps)

Named inputs (CLAUDE.md Guardrail #12, so the cost is the size of the names): the UTC day, the
labelled queries and the six days they name, the dev split's articles and two boundary strings.
Two populations are compared: C, the committed bytes, and T, the service through its route. The
floor is what the first reading recorded on the benchmark page - the encoder that wrote the
committed vectors, re-encoding them on another host at another time - and T against C is held to it.

**What it settles.** Whether, on this machine, T reads the reader's token ids, makes the vectors
the committed days hold and finds the labelled answers they find, each against its recorded bar.
**What it does not settle.** Other CPU classes, the reader's WebAssembly kernels, or an engine
release other than the one the service ran. Its recall is a lower bound for the reason
`evals/retrieval.py` states.

Exit 0 when a reading was written, whether or not a bar held: a figure wider than its bar is a
finding for a person, and fails nothing. Exit 2 when the instrument could not reproduce itself,
because then no reading is worth reading.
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
from utilities.encode_with_service_arm import read_service_identity
from utilities.judge_parity_readings import (
    DEFAULT_ANSWERS_LOST_ALLOWED,
    DEFAULT_FLOOR_DIFFERING_BYTE_SHARE,
    DEFAULT_FLOOR_WORST_BYTE_DELTA,
    DEFAULT_FLOOR_WORST_COSINE,
    DEFAULT_ID_MISSES_ALLOWED,
    Thresholds,
    Verdict,
)
from utilities.read_parity_inputs import read_parity_inputs
from utilities.record_parity_conditions import read_conditions
from utilities.run_parity_at_committed_level import measure_at_committed_level
from utilities.write_parity_reading import render_verdicts, write_reading

LOG: Final = logging.getLogger("idhazh.parity")
#: The caps the dropped-token distribution is read at, from the committed cap to the position table.
DEFAULT_REPORTED_CAPS: Final = (128, 160, 192, 224, 256, 320, 384, 448, 512)
#: An estimate: tokenizing about seven thousand texts takes seconds, so ten minutes means a fault.
DEFAULT_SUBPROCESS_TIMEOUT_SECONDS: Final = 600.0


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
    parser.add_argument("--reported-cap", type=int, action="append", dest="caps")
    parser.add_argument(
        "--statistic",
        action="append",
        choices=STATISTICS,
        dest="statistics",
        help="A statistic of the benchmark page to read (repeat); all when omitted.",
    )
    parser.add_argument(
        "--subprocess-timeout-seconds", type=float, default=DEFAULT_SUBPROCESS_TIMEOUT_SECONDS
    )
    bars = parser.add_argument_group("bars (the recorded floor and estimates to overrule)")
    bars.add_argument("--id-misses-allowed", type=int, default=DEFAULT_ID_MISSES_ALLOWED)
    bars.add_argument(
        "--floor-differing-byte-share", type=float, default=DEFAULT_FLOOR_DIFFERING_BYTE_SHARE
    )
    bars.add_argument(
        "--floor-worst-byte-delta", type=int, default=DEFAULT_FLOOR_WORST_BYTE_DELTA
    )
    bars.add_argument("--floor-worst-cosine", type=float, default=DEFAULT_FLOOR_WORST_COSINE)
    bars.add_argument("--answers-lost-allowed", type=int, default=DEFAULT_ANSWERS_LOST_ALLOWED)
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    args = _parse(argv)
    root = args.root.resolve()
    identity = read_service_identity()
    settings = config.load(root / "config")
    thresholds = Thresholds(
        id_misses_allowed=args.id_misses_allowed,
        floor_differing_byte_share=args.floor_differing_byte_share,
        floor_worst_byte_delta=args.floor_worst_byte_delta,
        floor_worst_cosine=args.floor_worst_cosine,
        answers_lost_allowed=args.answers_lost_allowed,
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
    )
    measured = measure_at_committed_level(run)
    verdicts: list[Verdict] = measured["verdicts"]
    write_reading(
        args.out,
        {
            "day": args.day,
            "graph_level": identity["graph_optimization_level"],
            "conditions": read_conditions(
                service_identity=identity,
                reader_runtimes=measured.get("reader_runtimes", {}),
            ),
            "thresholds": thresholds,
            "inputs": {
                "day_items": len(run.inputs.day.items),
                "day_items_earning_a_vector": len(run.inputs.day.earning),
                "day_committed_vectors": len(run.inputs.day.committed),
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
