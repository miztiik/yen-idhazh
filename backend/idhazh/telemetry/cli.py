"""Which subcommand of `idhazh telemetry` runs, and what does it take?

Routing only. Every subcommand's body is in the module that owns its question
(CLAUDE.md section 1a): `inventory.py` reads what one day recorded and
`republish.py` writes one day's projections again. Nothing in this file opens a
payload, derives a ledger path or counts a row.

    idhazh telemetry show    --date <d>   which instrument files that day has
    idhazh telemetry census  --date <d>   how that day's items ended
    idhazh telemetry publish --date <d>   write that day's projections again
    idhazh telemetry item <item_id> --date <d>
                                          health and separate item trace trees

Every subcommand is bounded by the one date it is handed, so none of them costs
more as the archive grows (Guardrail #12).

**A subcommand's own flags are declared by the module that owns it.** Every one
of them takes the same four arguments, which is why those are spelled once
below; `item` takes an item id as well, and that belongs beside the body that
reads it rather than in the router that hands it over.

The roots arrive from the caller rather than being derived here. `idhazh/cli.py`
already resolves the committed state and digest trees for every other verb, and
a second derivation of either path would be a second answer to where they are
(Guardrail #6). A flag overrides both, which is what lets a test drive this
against a tree of its own.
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
from idhazh.day_partition import day_dir
from idhazh.telemetry import inventory, item, republish
from idhazh.utc_clock import utc_now

#: The word that reaches this router. `idhazh/cli.py` holds it in one place -
#: the verb it lists and the verb it hands over on are the same string.
VERB: Final = "telemetry"


@dataclass(frozen=True)
class Subcommand:
    """One question this router answers, and the one-line help that names it.

    `arguments` is the hook for a subcommand that takes more than the four every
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
#:
#: The one that writes comes first, because it is the one a person has to mean.
SUBCOMMANDS: Final[tuple[Subcommand, ...]] = (
    Subcommand("publish", "Write one day's projections again from the day already on disk."),
    Subcommand("census", "Count how one day's items ended."),
    Subcommand("show", "List the instrument files one day has."),
    Subcommand("item", "Inspect one item's health and separate trace trees.", item.add_arguments),
)


def _parser() -> argparse.ArgumentParser:
    """One parser per subcommand, built from `SUBCOMMANDS` rather than by hand.

    Every subcommand takes the same four arguments because every one of them
    asks about one date in one pair of trees. Spelling them once means a
    subcommand cannot be added with a different idea of what `--date` means.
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
        child.add_argument(
            "--digest-root",
            type=Path,
            default=None,
            help="The published digest tree. Defaults to the committed one.",
        )
        if subcommand.arguments is not None:
            subcommand.arguments(child)
    return parser


#: What each reading subcommand calls. `publish` is not here: it is the one that
#: writes, and it takes inputs no reader needs.
READERS: Final[dict[str, Callable[..., list[str]]]] = {
    "show": inventory.files,
    "census": inventory.outcomes,
}


def main(argv: Sequence[str] | None, *, state_root: Path, digest_root: Path) -> int:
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
    digest = args.digest_root or digest_root

    if args.subcommand == "item":
        try:
            for line in item.report(
                state, item_id=args.item_id, date=date, config_dir=args.config
            ):
                print(line)
        except ValueError as refusal:
            parser.error(str(refusal))
        return 0

    if args.subcommand == "publish":
        target = day_dir(digest, date)
        if not (target / "digest.json").exists():
            parser.error(
                f"{date} is not published in that tree, so there is nothing to publish "
                f"the instrument for: no digest.json under "
                f"{target.relative_to(digest).as_posix()}"
            )
        published = republish.republish_day(
            state_root=state,
            digest_root=digest,
            date=date,
            settings=settings,
        )
        print(f"{date}: {len(published.dispatched)} projections written")
        print("  " + ", ".join(published.dispatched))
        return 0

    for line in READERS[args.subcommand](state, date=date):
        print(line)
    return 0
