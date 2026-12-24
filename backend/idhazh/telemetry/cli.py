"""Which subcommand of `idhazh telemetry` runs, and what does it take?

Routing only. Every subcommand's body is in the module that owns its question
(CLAUDE.md section 1a): `inventory.py` reads what one day recorded and `item.py`
one item's health and traces. Nothing in this file opens a payload, derives a
ledger path or counts a row.

    idhazh telemetry show    --date <d>   which instrument files that day has
    idhazh telemetry census  --date <d>   how that day's items ended
    idhazh telemetry item <item_id> --date <d>
                                          health and separate item trace trees

Every subcommand is bounded by the one date it is handed, so none of them costs
more as the archive grows (Guardrail #12).

**A subcommand's own flags are declared by the module that owns it.** Every one
of them takes the same three arguments, which is why those are spelled once
below; `item` takes an item id as well, and that belongs beside the body that
reads it rather than in the router that hands it over.

The state root arrives from the caller rather than being derived here.
`idhazh/cli.py` already resolves the committed tree for every other verb, and a
second derivation would be a second answer to where it is (Guardrail #6). A flag
overrides it, which is what lets a test drive this against a tree of its own.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date as date_type
from pathlib import Path
from typing import Final

from idhazh import config
from idhazh.command_logging import configure_command_logging
from idhazh.telemetry import inventory, item
from idhazh.utc_clock import utc_now

#: The word that reaches this router. `idhazh/cli.py` holds it in one place -
#: the verb it lists and the verb it hands over on are the same string.
VERB: Final = "telemetry"


@dataclass(frozen=True)
class Subcommand:
    """One question this router answers, and the one-line help that names it.

    `arguments` is the hook for a subcommand that takes more than the three every
    one of them takes. It is supplied by the module that owns the body, so the
    flag and the code that reads it are declared in one file and this router
    stays a router.
    """

    name: str
    summary: str
    arguments: Callable[[argparse.ArgumentParser], None] | None = None


#: Every subcommand, in the order `--help` lists them. This tuple IS the surface:
#: the parser is built from it and the dispatch below is keyed on it, so a
#: subcommand added here gets its flags and a subcommand not here does not run.
SUBCOMMANDS: Final[tuple[Subcommand, ...]] = (
    Subcommand("census", "Count how one day's items ended."),
    Subcommand("show", "List the instrument files one day has."),
    Subcommand("item", "Inspect one item's health and separate trace trees.", item.add_arguments),
)


def _parser() -> argparse.ArgumentParser:
    """One parser per subcommand, built from `SUBCOMMANDS` rather than by hand.

    Every subcommand takes the same three arguments because every one of them
    asks about one date in one tree. Spelling them once means a subcommand
    cannot be added with a different idea of what `--date` means.
    """
    parser = argparse.ArgumentParser(prog=f"idhazh {VERB}", description=__doc__)
    subparsers = parser.add_subparsers(dest="subcommand", required=True)
    for subcommand in SUBCOMMANDS:
        child = subparsers.add_parser(subcommand.name, help=subcommand.summary)
        child.add_argument(
            "--date", default=None, required=subcommand.name == "item",
            help="UTC day; required for item, otherwise defaults to today.",
        )
        child.add_argument("--config", type=Path, default=config.DEFAULT_CONFIG_DIR)
        child.add_argument(
            "--state-root",
            type=Path,
            default=None,
            help="The state tree to read. Defaults to the committed one.",
        )
        if subcommand.arguments is not None:
            subcommand.arguments(child)
    return parser


#: What each subcommand that reads one date prints. `item` is not here: it takes
#: an item id as well.
READERS: Final[dict[str, Callable[..., list[str]]]] = {
    "show": inventory.files,
    "census": inventory.outcomes,
}


def main(argv: Sequence[str] | None, *, state_root: Path) -> int:
    parser = _parser()
    args = parser.parse_args(argv)

    settings = config.load(args.config)
    configure_command_logging(settings.app.logging.level.value)

    date = args.date or utc_now()[:10]
    try:
        date_type.fromisoformat(date)
    except ValueError:
        parser.error(f"--date takes a YYYY-MM-DD day, not {date!r}")
    state = args.state_root or state_root

    if args.subcommand == "item":
        try:
            for line in item.report(
                state, item_id=args.item_id, date=date, config_dir=args.config
            ):
                print(line)
        except ValueError as refusal:
            parser.error(str(refusal))
        return 0

    for line in READERS[args.subcommand](state, date=date):
        print(line)
    return 0
