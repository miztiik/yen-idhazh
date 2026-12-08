"""The pipeline, as three stages a person can run one at a time.

Each stage takes a file and writes a file, which is the whole reason the
pipeline can be sharded across disposable machines and re-run cheaply. A stage
that only works as part of the whole is a stage nobody can debug.

    idhazh plan       read feeds, rank, record      -> state/raw/digest/run-plan/
    idhazh work       fetch, extract, summarize, score -> run/<date>/items/*
    idhazh record     commit what one shard settled -> state/
    idhazh assemble   collect what finished        -> frontend/public/... + state/

`idhazh run` is the three in order, which is what a developer wants and what
the daily workflow calls. `record` is not among the three: the daily workflow
runs it inside the worker job so a run that dies before it publishes still
keeps what it measured.

    idhazh backfill-vectors   re-encode named closed days whose vectors are short
    idhazh derived-paths      print the committed paths a rebuild owns

Neither is a stage. Nothing schedules the first; the second answers one question
for the commit step that runs seconds later, and its answer comes from
`idhazh.path_classes`.

    idhazh telemetry <subcommand>   read or republish one day's instrument
    idhazh gardener <subcommand>    list, plan or run the tasks that delete and rewrite

`telemetry` and `gardener` are the two verbs whose line is
`<verb> <subcommand> ...` rather than `<verb> --flags`. Their subcommands belong
to the package that owns them, so `idhazh.telemetry.cli` and
`idhazh.gardener.cli` parse them and this file hands over the rest of the line
unread.

Each stage is a module under `idhazh.stages`, and this router imports the
module rather than the names inside it. So `cli.stage_work` does not resolve,
and the only way to a stage is the module that defines it. A router that also
republished its workers' names would be a second import path nobody declared,
and every caller reaching through it would name the router as the home of code
the router does not contain.
"""

from __future__ import annotations

import argparse
import contextlib
import logging
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Final

from idhazh import (
    assemble,
    config,
    crash_trace,
    ledger,
    path_classes,
)
from idhazh.command_logging import configure_command_logging
from idhazh.contracts.base import WORK_JOB, ServerJob
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.knobs.observability import ObservabilityConfig
from idhazh.contracts.run_plan import RunPlan
from idhazh.embed import Embedder
from idhazh.evals import sampling
from idhazh.evals.hhem import (
    HhemScorer,
)
from idhazh.gardener import cli as gardener_cli
from idhazh.ledger import published_columns
from idhazh.publication_checks import PublicationCheckError
from idhazh.publication_checks import runner as publication_runner
from idhazh.similarity.assemble_story_clusters import AssemblyClustering
from idhazh.stages import (
    assemble as assemble_stage,
)
from idhazh.stages import (
    backfill_vectors,
    common,
    record,
    site_weight,
    work,
)
from idhazh.stages import (
    plan as plan_stage,
)
from idhazh.telemetry import (
    cli as telemetry_cli,
)
from idhazh.telemetry import native_capture


def _today() -> str:
    return assemble.utc_now()[:10]


#: The commit a verb is handed when it is not told one: a workflow always names
#: the real one, and a test or a local run takes this stand-in.
_STAND_IN_COMMIT: Final = "0" * 40


def _positive_int(text: str) -> int:
    """A whole number of at least 1, refused by name before any feed is read."""
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a whole number") from None
    if value < 1:
        raise argparse.ArgumentTypeError(f"{value} is below 1")
    return value


def _memory_profiling(text: str) -> bool:
    """Parse the public control without accepting truthy strings."""
    if text == "on":
        return True
    if text == "off":
        return False
    raise argparse.ArgumentTypeError("memory profiling must be 'on' or 'off'")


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
    exactly as the plan stage computes it, so the probe and the plan agree by
    construction rather than by lookup.

    Both, naming different runs, is a step that was handed one of them by
    mistake. Filing under either would put a machine on a run that never drew
    it, which is the one reading this ledger exists to make, so it is refused
    here instead.
    """
    if given is None:
        return plan_stage._run_id(date, execution)
    if execution is not None and given != plan_stage._run_id(date, execution):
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
    "plan",
    "shards",
    "work",
    "record",
    "fingerprint",
    "assemble",
    "run",
    "backfill-vectors",
    "derived-paths",
    "site-weight",
    "published-columns",
    "check-publication",
    # Listed so `--help` names every verb, and never parsed: `main` hands the
    # line to the telemetry or the gardener package before this parser is built.
    telemetry_cli.VERB,
    gardener_cli.VERB,
)


def _scorer(enabled: bool) -> object | None:
    """The faithfulness scorer, or nothing at all.

    A scorer that will not load costs the run its eval rows. It must never cost
    the run its digest: `stage_assemble` already bands every item from the
    model-free counterweights when no row exists. The first real runner attempt
    died here - a transformers upgrade broke the checkpoint's own modelling code
    and all four workers exited before summarizing a single article.
    """
    if not enabled:
        common.LOG.warning("faithfulness scoring disabled - no eval rows will be written")
        return None
    scorer = HhemScorer()
    try:
        scorer.load()
    except Exception as error:
        common.LOG.error(
            "the faithfulness scorer did not load, so this run writes no eval rows: %s: %s",
            type(error).__name__,
            error,
        )
        return None
    return scorer


def _scores_this_run(observability: ObservabilityConfig, *, run_id: str, flag_allows: bool) -> bool:
    """Whether the work stage should load a scorer for this run at all.

    Three things have to agree. `observability.evaluation_enabled` is the
    standing decision and is the default; `--no-faithfulness` overrides it for
    one invocation, because a flag beats a file and no flag turns the scorer
    back on; and at a rate below one the run has to be drawn.

    The draw is per run, so it is taken here rather than inside the item loop -
    a run scores everything or nothing (`evals/sampling.py`).
    """
    if not observability.evaluation_enabled:
        common.LOG.info("faithfulness scoring is off in config")
        return False
    if not flag_allows:
        return False
    if not sampling.run_is_sampled(run_id, observability.sample_rate):
        common.LOG.info(
            "run not drawn for scoring run_id=%s sample_rate=%s",
            run_id,
            observability.sample_rate,
        )
        return False
    return True


def _planned(date: str, execution: int | None, *, run_id: str | None = None) -> RunPlan:
    """The plan a later stage works from: the plan of the run `--execution` names.

    Without `--execution` the newest plan of the day is read, which is only right
    for a person's own run where one process planned alone. The run id is built
    here only when the execution is given: the plan stage's fallback counts off
    the next free run number, which names a run that has not planned yet.
    """
    expected = plan_stage._run_id(date, execution) if execution is not None else run_id
    if run_id is not None and expected != run_id:
        raise ValueError("selected execution differs from the expected RunPlan identity")
    return common._load_plan(date, expected)


def main(
    argv: Sequence[str] | None = None, *, native_host: HostHardwareRow | None = None,
    clustering: AssemblyClustering | None = None,
) -> int:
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
    parser.add_argument("--shards", type=int, default=None)
    parser.add_argument(
        "--selected-articles", type=Path,
        help="The verified selected-articles.json member for an explicit plan or work execution.",
    )
    parser.add_argument(
        "--selected-sha256",
        help="The exact producing member checksum, required when recording a selected plan.",
    )
    parser.add_argument(
        "--verify-selected-input", action="store_true",
        help="Verify the named shard before starting the model; print only its item count.",
    )
    parser.add_argument(
        "--server-pid",
        type=_positive_int,
        default=None,
        help="PID written by the model-server, for process-scoped host readings.",
    )
    parser.add_argument(
        "--execution",
        type=int,
        default=None,
        help=(
            "The identity of this execution, which becomes the run id after the date. "
            "CI passes the GitHub run id: GitHub allocates it, it is unique across "
            "every run of every workflow here, and no second execution can compute "
            "it. Left out, the run counts off the last committed manifest, which two "
            "overlapping runs were able to read the same answer from. A stage after "
            "the plan reads the plan of the run this names; left out, it reads the "
            "newest plan of the day, which may be another run's."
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
        "--no-faithfulness",
        action="store_true",
        help="Skip the scorer. The digest still publishes; the ledger stays empty.",
    )
    parser.add_argument(
        "--memory-profiling",
        type=_memory_profiling,
        default=None,
        metavar="{on,off}",
        help=(
            "Override observability.memory_profiling_enabled for this invocation. "
            "The value must be exactly on or off."
        ),
    )
    parser.add_argument(
        "--runner",
        default="local",
        help="Where the run happened. A laptop number is not a gate.",
    )
    parser.add_argument(
        "--cap",
        type=int,
        default=None,
        help=(
            "Take at most this many stories from each vertical when planning. For "
            "validation only: how big a day is is what a reader wants, not what a "
            "measurement needs."
        ),
    )
    parser.add_argument(
        "--article-limit",
        type=_positive_int,
        default=None,
        help=(
            "Plan at most this many stories for the whole run, best first. For a "
            "short test run; unset plans the full day. Shard count is separate."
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
            "A UTC day for `check-publication` or `backfill-vectors` to open, repeatable. "
            "`check-publication` checks every committed day when this is not given; "
            "`backfill-vectors` does no work without named days."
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
    if args.selected_articles is not None and (
        args.stage not in {"plan", "work"} or args.execution is None
    ):
        parser.error("--selected-articles requires an explicit plan or work execution")
    if (args.selected_sha256 is not None) != (
        args.stage == "plan" and args.selected_articles is not None
    ):
        parser.error("--selected-sha256 belongs to recording a selected plan")
    if args.selected_articles is not None and args.cap is not None:
        parser.error("selected input does not use a legacy vertical cap")
    if args.verify_selected_input and (args.stage != "work" or args.selected_articles is None):
        parser.error("--verify-selected-input requires selected work")
    if args.stage in {"plan", "run"} and args.shards is not None and args.shards < 1:
        parser.error("--shards must be at least 1")
    if args.stage != "plan" and args.shards is None:
        args.shards = 1

    try:
        settings = config.with_memory_profiling_override(
            config.load(args.config), args.memory_profiling
        )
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
        return _dispatch(parser, args, settings, native_host=native_host, clustering=clustering)


def _dispatch(
    parser: argparse.ArgumentParser, args: argparse.Namespace, settings: config.Settings,
    *, native_host: HostHardwareRow | None = None, clustering: AssemblyClustering | None = None,
) -> int:
    if args.stage == "derived-paths":
        # Above everything, including the config-dependent verbs: it reads one
        # tuple and prints one line, and the commit step that consumes it runs
        # seconds later. A fetcher started here would read every host's
        # robots.txt to answer a question about a tuple.
        if args.day_dir is None:
            parser.error(
                "derived-paths needs --day-dir: two of the paths sit inside the day this "
                "run published, and nothing else in this process says which day that is"
            )
        print(f"refresh_paths={path_classes.refresh_paths(day_dir=args.day_dir)}")
        return 0

    if args.stage == "site-weight":
        # Placed above the fetcher because measuring a directory reads no socket,
        # and starting one to do it would read every host's robots.txt for nothing.
        if args.site_tree is None:
            parser.error("site-weight needs --site-tree: the built bundle to measure")
        return site_weight.stage_site_weight(
            args.site_tree,
            settings.app.retention,
            items_per_day=settings.app.run.safety_ceiling_per_run,
        )

    if args.stage == "published-columns":
        # Beside site-weight for the same reason: the answer is a fact about the
        # built tree, not about the open web.
        if args.site_tree is None:
            parser.error("published-columns needs --site-tree: the built bundle to check")
        return published_columns.check(args.site_tree, settings.ledgers.data_explorer_ledgers)

    if args.stage == "check-publication":
        # Above the fetcher for the same reason site-weight is: reading committed
        # files decides nothing about the open web, and starting a fetcher to do
        # it would read every host's robots.txt for nothing.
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

    date = args.date or _today()
    # A legacy full run shares one crawler permission cache. Selected work never dials sources.
    read_url = (
        common.live_fetcher(settings)
        if args.stage in {"plan", "run"} and args.selected_articles is None else None
    )

    if args.stage == "backfill-vectors":
        return backfill_vectors.stage_backfill_vectors(
            root=common.PUBLIC_ROOT,
            index_root=assemble_stage._index_root(),
            today=min(date, _today()),
            dates=args.day,
            embedder=Embedder(config.REPO_ROOT, settings.app.assist),
        )

    if args.stage == "shards":
        plan = _planned(date, args.execution)
        if plan.shards is None:
            parser.error(f"run {plan.run_id} has no recorded shard count")
        # stdout carries the answer and stderr carries the logs, so a caller
        # reads one number without parsing a log line.
        print(plan.shards)
        return 0

    if args.stage in ("plan", "run"):
        if args.selected_articles is not None:
            plan = plan_stage.stage_selected_plan(
                date, settings=settings, commit_sha=args.commit, execution=args.execution,
                member=args.selected_articles, member_sha256=args.selected_sha256,
                article_limit=args.article_limit, shards=args.shards,
            )
        else:
            plan = plan_stage.stage_plan(
                date,
                settings=settings,
                commit_sha=args.commit,
                fetcher=read_url,
                cap=args.cap,
                article_limit=args.article_limit,
                execution=args.execution,
                shards=args.shards,
            )
        if plan.selected_input is None:
            common.LOG.info(
                "planned date=%s items=%s feeds=%s", date, len(plan.items), plan.feeds_read
            )
        else:
            common.LOG.info(
                "planned selected input date=%s attempt=%s items=%s member_sha256=%s",
                date, plan.selected_input.attempt, len(plan.items),
                plan.selected_input.artifact_sha256,
            )

    if args.stage in ("work", "run"):
        work_plan = _planned(date, args.execution, run_id=args.run_id)
        if (work_plan.selected_input is None) != (args.selected_articles is None):
            parser.error("work must use the exact input variant of its native plan")
        if read_url is None and work_plan.selected_input is None:
            read_url = common.live_fetcher(settings)
        prepared = None if args.selected_articles is None else work.read_prepared_selection(
            work_plan, settings=settings, commit_sha=args.commit, member=args.selected_articles,
            shard=args.shard, shards=args.shards,
        )
        if args.verify_selected_input:
            assert prepared is not None
            print(len(prepared))
            return 0
        work.stage_work(
            work_plan,
            settings=settings,
            commit_sha=args.commit,
            scorer=None if prepared == {} else _scorer(
                _scores_this_run(
                    settings.app.observability,
                    run_id=work_plan.run_id,
                    flag_allows=not args.no_faithfulness,
                )
            ),
            shard=args.shard,
            shards=args.shards,
            fetcher=read_url,
            prepared=prepared,
            server_pid=args.server_pid,
            native_host=native_host,
        )

    if args.stage == "record":
        record.stage_record(
            _planned(date, args.execution),
            settings=settings,
            commit_sha=args.commit,
            shard=args.shard,
            shards=args.shards,
        )
        return 0

    # An opening capture belongs to the runner even when there is no work plan.
    if args.stage == "fingerprint":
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

    if args.stage in ("assemble", "run"):
        assemble_plan = _planned(date, args.execution, run_id=args.run_id)
        assemble_stage.stage_assemble(
            assemble_plan,
            settings=settings,
            commit_sha=args.commit,
            runner=args.runner,
            clustering=clustering,
        )

    return 0
