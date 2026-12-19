"""Route the independent Python operator commands.

Digest Work, Record and publication run through their own TypeScript entry
points. Telemetry and Gardener still own their Python subcommand parsers, so
this router hands each the rest of its command line unread.
"""

from __future__ import annotations

import argparse
import contextlib
import logging
import sys
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

from idhazh import (
    config,
    crash_trace,
    ledger,
    path_classes,
)
from idhazh.command_logging import configure_command_logging
from idhazh.contracts.base import WORK_JOB, ServerJob
from idhazh.gardener import cli as gardener_cli
from idhazh.ledger import published_columns
from idhazh.publication_checks import PublicationCheckError
from idhazh.publication_checks import runner as publication_runner
from idhazh.stages import common, site_weight
from idhazh.telemetry import (
    cli as telemetry_cli,
)
from idhazh.telemetry import native_capture

#: The commit a verb is handed when it is not told one: a workflow always names
#: the real one, and a test or a local run takes this stand-in.
_STAND_IN_COMMIT: Final = "0" * 40


def _machine_run(
    parser: argparse.ArgumentParser,
    *,
    date: str,
    given: str | None,
    execution: int | None,
) -> str:
    """The run a machine row is filed under: the one it was handed, or this execution's.

    A workflow that mints its own name hands it over with `--run-id`, so that a
    night's rows cannot arrive under two addresses. A
    digest run names an execution instead, and the address is computed from it
    exactly as the planner computes it, so the probe and the plan agree by
    construction rather than by lookup.

    Both, naming different runs, is a step that was handed one of them by
    mistake. Filing under either would put a machine on a run that never drew
    it, which is the one reading this ledger exists to make, so it is refused
    here instead.
    """
    if given is None:
        return common._run_id(date, execution)
    if execution is not None and given != common._run_id(date, execution):
        parser.error(
            f"--run-id {given} and --execution {execution} name different runs, so "
            "the machine row would claim a run that never drew it"
        )
    return given


#: Every verb this router accepts, and the whole of what `--help` lists. Named
#: here rather than inline so that the workflows can be held against it: a
#: workflow step spelling a verb this tuple does not carry is a run that dies
#: mid-pipeline, and the only way to catch that before the runner does is to
#: read both sides.
STAGES: Final[tuple[str, ...]] = (
    "fingerprint",
    "derived-paths",
    "site-weight",
    "published-columns",
    "check-publication",
    # Listed so `--help` names every verb, and never parsed: `main` hands the
    # line to the telemetry or the gardener package before this parser is built.
    telemetry_cli.VERB,
    gardener_cli.VERB,
)


def main(argv: Sequence[str] | None = None) -> int:
    crash_trace.install()
    words = list(sys.argv[1:]) if argv is None else list(argv)
    if words and words[0] == telemetry_cli.VERB:
        # The one verb whose rest-of-line belongs to somebody else. Its
        # subcommands are the telemetry package's own surface, so handing over
        # here is what keeps this file a router: the alternative is a second
        # positional that every other verb would also have to carry.
        #
        # The roots come from here because this file is where they are resolved
        # for every other verb. The committed tree is the one an operator means;
        # a trial run's swap below is deliberately not applied, because the
        # question `telemetry show` answers is about the day that published.
        return telemetry_cli.main(
            words[1:], state_root=common.STATE_ROOT, digest_root=common.PUBLIC_ROOT
        )
    if words and words[0] == gardener_cli.VERB:
        # The same hand-over, for the same reason. The gardener resolves its own
        # checkout, because what it runs in is a checkout rather than a state tree.
        return gardener_cli.main(words[1:])

    parser = argparse.ArgumentParser(prog="idhazh", description=__doc__)
    parser.add_argument("stage", choices=STAGES)
    parser.add_argument("--date", default=None, help="Defaults to today, UTC.")
    parser.add_argument("--config", type=Path, default=config.DEFAULT_CONFIG_DIR)
    parser.add_argument("--commit", default=_STAND_IN_COMMIT)
    parser.add_argument("--shard", type=int, default=0)
    parser.add_argument(
        "--execution",
        type=int,
        default=None,
        help=(
            "The identity of this execution, which becomes the run id after the date. "
            "CI passes the GitHub run id: GitHub allocates it, it is unique across "
            "every run of every workflow here. `fingerprint` files its row under it."
        ),
    )
    parser.add_argument(
        "--run-id",
        default=None,
        help=(
            "Which run this is. A workflow that mints its own name hands it to every verb "
            "that writes a row, so a night's rows cannot arrive under two addresses. "
            "A digest run computes its own from --execution instead."
        ),
    )
    parser.add_argument(
        "--job",
        type=ServerJob,
        help=(
            "The runner job writing this row. An explicit value takes precedence over "
            "GITHUB_JOB for native fingerprints."
        ),
    )
    parser.add_argument(
        "--pipeline-name",
        default=None,
        help="Generic pipeline identity for reusable telemetry; pair with --task-name.",
    )
    parser.add_argument(
        "--task-name",
        default=None,
        help="Generic task identity for reusable telemetry; pair with --pipeline-name.",
    )
    parser.add_argument(
        "--site-tree",
        type=Path,
        default=None,
        help=(
            "The built bundle `site-weight` measures - the directory the Pages deploy "
            "uploads, and the tree `published-columns` checks. Required, and "
            "deliberately without a default: a default is how this came to measure "
            "the committed payloads instead of the site."
        ),
    )
    parser.add_argument(
        "--day",
        action="append",
        default=[],
        metavar="YYYY-MM-DD",
        help=(
            "A UTC day for `check-publication` to open, repeatable. "
            "`check-publication` checks every committed day when this is not given."
        ),
    )
    parser.add_argument(
        "--day-dir",
        default=None,
        help=(
            "The published day's directory, as the workflow already derived it: "
            "frontend/public/digest/<YYYY>/<MM>/<DD>. `derived-paths` names two files "
            "inside it one at a time, because the day's directory itself is never "
            "handed back - it also holds the day's charts, and a raced chart is "
            "dropped before the rebase instead."
        ),
    )
    parser.add_argument(
        "--digest-root",
        type=Path,
        default=common.PUBLIC_ROOT,
        help=(
            "The committed day payloads `check-publication` reads. It defaults to the "
            "real tree, unlike --site-tree, because there is exactly one committed "
            "tree and a run against the wrong one cannot silently pass."
        ),
    )
    parser.add_argument(
        "--state-root",
        type=Path,
        default=None,
        help=(
            "Where the ledgers under `state/` are read and written. It defaults to the "
            "committed state tree; name it to point a run at a scratch copy."
        ),
    )
    args = parser.parse_args(argv)
    if args.shard < 0:
        parser.error("--shard cannot be negative")

    try:
        settings = config.load(args.config)
    except ValueError as error:
        parser.error(str(error))
    configure_command_logging(settings.app.logging.level.value)
    # One place, once, before any stage opens a ledger. A trial run exercises
    # production's code path and must not be readable as a production day, and
    # the only way to guarantee that for every ledger at once is to overlay
    # the registry every door file resolves through (Guardrail #6). This
    # leaves `common.STATE_ROOT` meaning `state/` for every stage; the
    # overlay rewrites the tier-first path a door file resolves to, so a
    # stage that writes `state/raw/<ledger>/...` ends up at
    # `state/raw/<trial-segments>/<ledger>/...` without reading its own root
    # differently.
    trial_segments = tuple(
        part
        for part in (
            settings.app.run.trial_state_dirname,
            settings.app.run.trial_case_dirname,
        )
        if part is not None
    )
    with contextlib.ExitStack() as trial_registry:
        if trial_segments:
            trial_registry.enter_context(
                ledger.use_registry(ledger.overlay_registry(trial_segments))
            )
            logging.getLogger(__name__).warning(
                "trial run: every ledger goes to state/<tier>/%s and no published series reads it",
                Path(*trial_segments).as_posix(),
            )
        return _dispatch(parser, args, settings)


def _dispatch(
    parser: argparse.ArgumentParser, args: argparse.Namespace, settings: config.Settings,
) -> int:
    if args.stage == "derived-paths":
        # Above everything, including the config-dependent verbs: it reads one
        # tuple and prints one line, and the commit step that consumes it runs
        # seconds later.
        if args.day_dir is None:
            parser.error(
                "derived-paths needs --day-dir: two of the paths sit inside the day this "
                "run published, and nothing else in this process says which day that is"
            )
        print(f"refresh_paths={path_classes.refresh_paths(day_dir=args.day_dir)}")
        return 0

    if args.stage == "site-weight":
        # Measuring a directory reads no socket.
        if args.site_tree is None:
            parser.error("site-weight needs --site-tree: the built bundle to measure")
        return site_weight.stage_site_weight(
            args.site_tree,
            settings.app.retention,
        )

    if args.stage == "published-columns":
        # Beside site-weight for the same reason: the answer is a fact about the
        # built tree, not about the open web.
        if args.site_tree is None:
            parser.error("published-columns needs --site-tree: the built bundle to check")
        return published_columns.check(args.site_tree, settings.ledgers.data_explorer_ledgers)

    if args.stage == "check-publication":
        # Reading committed files decides nothing about the open web.
        #
        # A wiring fault in the check package is not a broken day, so it exits on
        # its own code: 1 says a day is wrong, 2 says the thing that checks days
        # is wrong, and an operator reading a workflow log can tell them apart.
        try:
            return publication_runner.run_publication_checks(
                args.digest_root,
                args.day,
                state_dir=common.STATE_ROOT if args.state_root is None else args.state_root,
                run_id=args.run_id,
                commit_sha=args.commit,
            )
        except PublicationCheckError as error:
            logging.getLogger(__name__).error("check-publication is mis-wired: %s", error)
            return 2

    # An opening capture belongs to the runner even when there is no work plan.
    if args.stage == "fingerprint":
        date = args.date or datetime.now(UTC).date().isoformat()
        run_id = _machine_run(parser, date=date, given=args.run_id, execution=args.execution)
        native_capture.file_opening(
            date=date,
            writer=native_capture.writer_for_task(
                run_id, args.commit, shard=args.shard, job=args.job,
                pipeline=args.pipeline_name or "operator",
                task=args.task_name or args.job or WORK_JOB,
            ),
            settings=settings,
            state=common.STATE_ROOT,
        )
        return 0

    return 0
