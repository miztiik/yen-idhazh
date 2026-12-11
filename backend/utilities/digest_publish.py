"""How do WORK and ASSEMBLE publish only their completed, declared outputs?"""

from __future__ import annotations

import argparse
import dataclasses
import hashlib
import json
import os
import shutil
import sys
import tempfile
from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from idhazh import completed_writes, config, run_context, telemetry
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.task_performance import TaskPerformanceOutcome
from idhazh.ledger import staging
from idhazh.read_selected_articles import read_selected_input
from idhazh.similarity.assemble_story_clusters import (
    AssemblyClustering,
    StoryClustering,
    read_story_base,
)
from idhazh.telemetry import machine_api, machine_evidence, task_probe
from idhazh.telemetry.digest_processes import DigestWorkProcesses
from idhazh.telemetry.publish.story_clusters import accepted_days
from utilities import digest_performance, machine_task, model_runtime, publication_evidence
from utilities.publication_conflict import capture_publication_delta, replay_publication_delta
from utilities.publication_git import Repository
from utilities.publication_inputs import ledger_window, materialize, named_entries
from utilities.publication_request import (
    IntegrityError,
    PublicationRequest,
    Write,
    contains,
    safe_file,
)
from utilities.publish_to_repo import PublicationResult, publish
from utilities.push_retry import DEFAULT_CONFIG, load_retry

INVENTORY = "frontend/public/publication.json"
VERBS = {
    "work": ("work", "record"),
    "assemble": ("assemble",),
}


def permissions(job: str, *, date: str) -> tuple[str, ...]:
    """Ledger registry declarations, never a blanket state staging exception."""
    ledgers = tuple(
        staging.staged_path(name)
        for name, held in staging.REGISTRY.items()
        if job in held.job_labels
    )
    ledgers = (*ledgers, *digest_performance.approved_scope(job, date))
    if job == "assemble":
        from idhazh.path_classes import DERIVED

        day = "frontend/public/digest/" + date.replace("-", "/")
        return tuple(
            dict.fromkeys(
                (
                    *ledgers,
                    day,
                    *(path.format(day_dir=day) for path in DERIVED),
                )
            )
        )
    return (*ledgers, INVENTORY)


def _flag(args: list[str], name: str, default: str = "") -> str:
    return args[args.index(name) + 1] if name in args else default


def measure(command: list[str]) -> int:
    digest_work = command[:1] == ["--digest-work-cgroup"]
    return machine_task.run(command[1:] if digest_work else command, digest_work_cgroup=digest_work)


def identify(args: list[str], *, job: str) -> WriterIdentity:
    date = _flag(args, "--date", os.environ.get("PUBLISH_DATE", ""))
    execution = _flag(args, "--execution", os.environ.get("GITHUB_RUN_ID", ""))
    return WriterIdentity(
        run_id=_flag(args, "--run-id", f"{date}-{execution}"),
        attempt=run_context.run_attempt(),
        job=ServerJob(job),
        shard=int(_flag(args, "--shard", os.environ.get("SHARD", "0"))),
        producer="utilities.digest_publish",
        git_sha=_flag(args, "--commit", os.environ.get("GITHUB_SHA", "")),
    )


def _source_revision(git: Repository, head: str) -> str:
    imported = git.run("rev-parse", "--verify", "--quiet", "refs/worktree/publication-input-state")
    return imported.stdout.decode().strip() if imported.returncode == 0 else head


def clustering_for(
    repo: Path,
    date: str,
    settings: config.Settings,
    service: StoryClustering,
    *,
    publish: bool = True,
) -> AssemblyClustering:
    """Read only committed credit for reports, never contents of a worktree draft."""
    git = Repository(repo)
    source = _source_revision(git, git.git("rev-parse", "HEAD").strip())
    now = datetime.now(UTC)
    workspace = repo / "backend" / "var"
    workspace.mkdir(parents=True, exist_ok=True)
    published_days = settings.app.collect.published_window_days
    with tempfile.TemporaryDirectory(dir=workspace, prefix="story-base-") as directory:
        scratch = Path(directory)
        if publish and date == now.date().isoformat():
            retained = accepted_days(now.date(), config_dir=settings.config_dir)
            materialize(
                git, source,
                (
                    *ledger_window(LedgerName.PUBLISHED, through=date, days=published_days + 1),
                    *ledger_window(LedgerName.STORY_CLUSTERS, through=date, days=len(retained)),
                ),
                scratch,
            )
        base = read_story_base(
            scratch / "state", config_dir=settings.config_dir, revision=source, day=date,
            published_days=published_days, now=now, publish=publish,
        )
    return AssemblyClustering(service, base)


def run(args: list[str], *, story_service: StoryClustering | None = None) -> int:
    """Observe one real producer invocation, including completed writes before failure."""
    from idhazh import cli
    from idhazh.stages import common

    verb = args[0]
    job = _flag(args, "--job", os.environ.get("GITHUB_JOB", ""))
    if job not in VERBS:
        job = "work" if verb in {"work", "record"} else verb
    identity = identify(args, job=job)
    date = _flag(args, "--date", os.environ.get("PUBLISH_DATE", ""))
    if identity.job is None:
        raise ValueError("digest publication requires a workflow job identity")
    job = ServerJob(identity.job)
    if verb == "fingerprint":
        digest_performance.capture(config.REPO_ROOT, identity, date, config.load())
        return 0

    writes: dict[Path, str] = {}
    try:
        profile: AbstractContextManager[machine_api.TaskClose | None] = nullcontext(None)
        work_window = None
        native_host = None
        if verb in ("work", "assemble"):
            observability = config.load().app.observability
            repo = config.REPO_ROOT
            opening = digest_performance.read_opening(repo, identity, date)
            if verb == "work":
                if opening is not None and isinstance(opening.row, HostHardwareRow):
                    native_host = opening.row
                elif observability.host_fingerprint:
                    machine_api.warn("Digest work hardware unavailable: no verified opening")
            recording = task_probe.Recording.for_job(repo, opening)
            expected = digest_performance.task_file(identity, verb, date)
            owned = (
                DigestWorkProcesses(recording.client, repo)
                if verb == "work" and recording is not None else None
            )
            measurement = task_probe.profile(
                recording, expected,
                digest_performance.bundle(repo, identity),
                ready_work=verb == "work", owned=owned,
            )
            if verb == "work":
                work_window = task_probe.ReadyWorkWindow(
                    measurement, owned=owned, expected=expected,
                )
            else:
                profile = measurement
        with (
            profile as observation,
            (work_window or nullcontext()),
            completed_writes.collect() as writes,
        ):
            clustering = (
                clustering_for(config.REPO_ROOT, date, config.load(), story_service)
                if verb == "assemble" and story_service is not None else None
            )
            result = cli.main(
                args, native_host=native_host, clustering=clustering, work_window=work_window,
            )
            if observation is not None and result:
                observation.outcome = "error"
            return result
    finally:
        if verb == "work":
            trace = telemetry.committed_trace_path(
                common.STATE_ROOT,
                run_id=identity.run_id,
                attempt=identity.attempt,
                job=job,
                shard=identity.shard,
            )
            if trace.is_file():
                writes[trace.absolute()] = hashlib.sha256(trace.read_bytes()).hexdigest()
        publication_evidence.save(config.REPO_ROOT, identity, verb, writes)


def close_serving(args: list[str]) -> int:
    """Close the launched model's serving observation and retain its exact receipt."""
    parser = argparse.ArgumentParser(description=close_serving.__doc__)
    parser.add_argument("--date", required=True)
    parser.add_argument("--execution", required=True)
    parser.add_argument("--shard", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument(
        "--runtime-outcome", required=True, choices=("success", "failure", "cancelled", "skipped"),
    )
    parsed = parser.parse_args(args)
    outcome: TaskPerformanceOutcome = "error"
    if parsed.runtime_outcome == "cancelled":
        outcome = "cancelled"
    elif parsed.runtime_outcome == "success":
        outcome = "success"
    repo = config.REPO_ROOT
    identity = identify(args, job="work")
    observation = model_runtime.close_serving_observation(repo / "config", "llama-server", outcome)
    recording = digest_performance.recording(repo, identity, parsed.date)
    if observation is not None and recording is not None:
        try:
            recording.record(
                digest_performance.task_file(identity, digest_performance.SERVE, parsed.date),
                digest_performance.bundle(repo, identity), observation,
            )
        except (OSError, ValueError, machine_api.MachineApiError) as error:
            machine_api.unavailable(digest_performance.SERVE, "serving receipt", error)
    return 0


def inventory_preparation(
    repo: Path,
    original: PublicationRequest,
) -> Callable[[str, PublicationRequest], PublicationRequest]:
    """Replay named inventory deltas through the existing inventory writer."""
    git = Repository(repo)
    before_entry = git.entry(
        original.writes[INVENTORY].baseline_tip or original.source_tip, INVENTORY
    )
    before = (
        git.blob(before_entry.oid).decode()
        if before_entry
        else PublicationInventory(version=PublicationInventory.schema_version(), dates=[]).to_json()
    )
    delta = capture_publication_delta(before, (repo / INVENTORY).read_text(encoding="utf-8"))

    def replay(base: str, active: PublicationRequest, scratch: Path) -> PublicationRequest:
        materialize(git, base, (INVENTORY,), scratch)
        for path in active.writes:
            if path == INVENTORY:
                continue
            target = scratch / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((repo / path).read_bytes())
        # Some unchanged paths in a named delta are metadata-only reads.
        named = tuple(f"frontend/public/{path}" for path in delta.public_paths) + tuple(
            f"state/{path}" for path in delta.state_paths
        )
        materialize(git, base, tuple(path for path in named if path not in active.writes), scratch)
        replay_publication_delta(scratch / "frontend" / "public", scratch / "state", delta)
        data = (scratch / INVENTORY).read_bytes()
        (repo / INVENTORY).write_bytes(data)
        writes = {
            path: (
                dataclasses.replace(write, baseline=git.entry(base, path), baseline_tip=base)
                if write.immutable or path == INVENTORY
                else dataclasses.replace(
                    write,
                    baseline_tip=write.baseline_tip or active.source_tip,
                )
            )
            for path, write in active.writes.items()
        }
        writes[INVENTORY] = Write(hashlib.sha256(data).hexdigest(), git.entry(base, INVENTORY))
        return dataclasses.replace(active, source_tip=base, writes=writes)

    def prepare(base: str, active: PublicationRequest) -> PublicationRequest:
        scratch = repo / "backend" / "var" / "publication" / f"inventory-{uuid4().hex}"
        scratch.mkdir(parents=True)
        try:
            return replay(base, active, scratch)
        finally:
            shutil.rmtree(scratch)

    return prepare


def request_for(
    *,
    repo: Path,
    identity: WriterIdentity,
    date: str,
    plan: RunPlan | None = None,
    source_commit: str | None = None,
    story_service: StoryClustering | None = None,
    settings: config.Settings | None = None,
) -> PublicationRequest:
    """The writes one digest job may publish.

    `plan` is the planner's selection, which assembly needs. `source_commit` is
    set only by a recovery, which publishes content a retained run produced.
    """
    git = Repository(repo)
    head = git.git("rev-parse", "HEAD").strip()
    source = _source_revision(git, head)
    if identity.job is None:
        raise ValueError("digest publication requires a workflow job identity")
    job = ServerJob(identity.job)
    settings = settings if settings is not None else config.load()
    hashes = publication_evidence.read(
        repo, identity, VERBS[job], excluded=(staging.staged_path(LedgerName.TASK_PERFORMANCE),),
    )
    has_assembly = job is ServerJob.ASSEMBLE and any(
        not contains(machine_evidence.raw_scope(machine_evidence.HOST, date), path)
        for path in hashes
    )
    for path, digest in digest_performance.evidence(repo, identity, date).items():
        if path in hashes and hashes[path] != digest:
            raise IntegrityError("completed receipts disagree about the same file", (path,))
        hashes[path] = digest
    authority = permissions(job, date=date)
    mutable: tuple[str, ...] = (INVENTORY,)
    clusters_mutable: tuple[str, ...] = ()
    prepared_cutoff: datetime | None = None
    top_stories_mutable: tuple[str, ...] = ()
    selection_run_mutable: tuple[str, ...] = ()
    if job is ServerJob.ASSEMBLE:
        from idhazh.path_classes import DERIVED
        from utilities import digest_assemble

        day = "frontend/public/digest/" + date.replace("-", "/")
        if has_assembly and story_service is not None:
            authority = (*authority, digest_assemble.story_clusters_scope(date))
        mutable = (
            *tuple(path.format(day_dir=day) for path in DERIVED),
            day,
        )
        clusters = digest_assemble.clusters_candidate(
            repo, date, identity, hashes, base=source, service=story_service,
            delivery=plan.run_id if plan is not None else identity.run_id,
        )
        digest_path = f"{day}/digest.json"
        if (
            clusters is None and story_service is not None and digest_path in hashes
            and date == datetime.now(UTC).date().isoformat()
        ):
            accepted = git.entry(source, digest_path)
            if accepted is None or hashlib.sha256(
                git.blob(accepted.oid, fetches=True)
            ).hexdigest() != hashes[digest_path]:
                raise IntegrityError("live digest lacks its story-clusters receipt", (digest_path,))
        if clusters is not None:
            path, row = clusters
            prepared_cutoff = row.active.cutoff
            previous = git.entry(source, path)
            if previous is not None:
                previous_hash = hashlib.sha256(git.blob(previous.oid, fetches=True)).hexdigest()
                if previous_hash != hashes[path]:
                    raise IntegrityError(
                        "story-clusters would replace committed raw evidence", (path,)
                    )
                del hashes[path]
            else:
                clusters_mutable = (path,)
        selected_top_stories = digest_assemble.top_stories_candidate(repo, date, identity, hashes)
        if selected_top_stories is not None:
            previous = git.entry(source, selected_top_stories)
            if previous is not None:
                previous_hash = hashlib.sha256(git.blob(previous.oid, fetches=True)).hexdigest()
                if previous_hash != hashes[selected_top_stories]:
                    raise IntegrityError(
                        "top stories observation would replace committed raw evidence",
                        (selected_top_stories,),
                    )
                del hashes[selected_top_stories]
            else:
                top_stories_mutable = (selected_top_stories,)
        selection_run = digest_assemble.selection_run_candidate(repo, date, identity, hashes)
        if selection_run is not None:
            previous = git.entry(source, selection_run)
            if previous is not None:
                previous_hash = hashlib.sha256(git.blob(previous.oid, fetches=True)).hexdigest()
                if previous_hash != hashes[selection_run]:
                    raise IntegrityError(
                        "top stories run observation would replace committed raw evidence",
                        (selection_run,),
                    )
                del hashes[selection_run]
            else:
                selection_run_mutable = (selection_run,)
    writes = publication_evidence.confirmed(
        git,
        hashes,
        source=source,
        permissions=authority,
        mutable=(*mutable, *clusters_mutable, *top_stories_mutable, *selection_run_mutable),
        code_source=head,
    )
    request = PublicationRequest(
        identity,
        os.environ.get("COMMIT_MESSAGE", f"{identity.job}: {date}"),
        source,
        authority,
        (),
        writes,
        preparation_scopes=(INVENTORY,) if INVENTORY in writes else (),
    )
    if INVENTORY in writes:
        request = dataclasses.replace(
            request, prepare=inventory_preparation(repo, request)
        )
    if has_assembly:
        from utilities import digest_assemble

        if plan is None:
            raise ValueError("assembly publication needs the planner's selection")
        request = dataclasses.replace(
            request, preparation_scopes=(
                *mutable,
                digest_assemble.count_scope(date),
                digest_assemble.story_clusters_scope(date),
                digest_assemble.top_stories_scope(date),
                digest_assemble.selection_run_scope(date),
            )
        )
        rebuild = digest_assemble.preparation(
            repo,
            request,
            date=date,
            settings=settings,
            plan=plan,
            source_commit=source_commit,
            story_service=story_service,
            prepared_cutoff=prepared_cutoff,
        )
        if plan.selected_input is not None:
            scratch = repo / "backend" / "var" / "publication" / f"selection-{uuid4().hex}"
            scratch.mkdir(parents=True)
            try:
                digest_assemble.require_selected_candidate(
                    git, source, plan, request, settings=settings, scratch=scratch,
                )
            finally:
                shutil.rmtree(scratch)

        request = dataclasses.replace(
            request,
            prepare=rebuild,
        )
        if source_commit is None:
            from utilities import prepare_corpus_publication

            request = dataclasses.replace(
                request,
                optional_prepare=prepare_corpus_publication.preparation(repo, request, date=date),
            )
    return request


def deliver(repo: Path, request: PublicationRequest) -> PublicationResult:
    """Deliver an independently declared request and report its observed publication tip."""
    result = publish(request, repo=repo, retry=load_retry(repo / DEFAULT_CONFIG))
    print(json.dumps(dataclasses.asdict(result), default=str))
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with Path(output).open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(f"prepared={'true' if result.prepared else 'false'}\n")
            handle.write(f"candidate={result.observed_tip or result.candidate or ''}\n")
    return result


def land(
    *,
    repo: Path,
    identity: WriterIdentity,
    date: str,
    plan: RunPlan | None = None,
    source_commit: str | None = None,
    story_service: StoryClustering | None = None,
) -> PublicationResult:
    return deliver(
        repo,
        request_for(
            repo=repo,
            identity=identity,
            date=date,
            plan=plan,
            source_commit=source_commit,
            story_service=story_service,
        ),
    )


def published_inputs(
    repo: Path,
    tip: str,
    *,
    date: str | None = None,
    settings: config.Settings | None = None,
    identity: WriterIdentity | None = None,
) -> None:
    """Validate every named local input before importing the actual published bytes."""
    from idhazh.contracts.publication_receipt import PublicationReceipt
    from utilities.digest_assemble import resolved_inputs

    git = Repository(repo)
    entry = git.entry(tip, INVENTORY)
    if entry is None:
        raise ValueError("published revision has no publication inventory")
    inventory = PublicationInventory.model_validate_json(git.blob(entry.oid, fetches=True))
    public_inputs = (
        INVENTORY,
        *(f"frontend/public/{held.path}" for held in inventory.entries if held.root == "public"),
    )
    settings = config.load() if settings is None else settings
    date = date or max(inventory.dates, default=datetime.now(UTC).date().isoformat())
    state_inputs = tuple(
        path
        for path in resolved_inputs(git, tip, date=date, settings=settings)
        if path.startswith("state/")
    )
    inputs = (*public_inputs, *state_inputs)
    known: dict[str, str] = {}
    job = identity.task_key if identity is not None else os.environ.get("GITHUB_JOB", "")
    if job in VERBS:
        receipts = tuple(
            repo / publication_evidence.ROOT / job / f"{verb}-0.json" for verb in VERBS[job]
        )
    elif job == "backfill":
        receipts = (repo / publication_evidence.ROOT / ServerJob.OPERATOR / "backfill-0.json",)
    else:
        receipts = ()
    for receipt_path in receipts:
        if receipt_path.is_file():
            receipt = PublicationReceipt.read(receipt_path)
            if (identity is not None and receipt.identity != identity) or (
                identity is None
                and (
                    receipt.identity.run_id.split("-", 3)[-1] != os.environ.get("GITHUB_RUN_ID", "")
                    or receipt.identity.attempt != run_context.run_attempt()
                    or receipt.identity.git_sha != os.environ.get("GITHUB_SHA", "")
                )
            ):
                raise IntegrityError(
                    "build input receipt belongs to another invocation", (str(receipt_path),)
                )
            known.update(receipt.writes)
    head = git.git("rev-parse", "HEAD").strip()
    imported = git.run("rev-parse", "--verify", "--quiet", "refs/worktree/publication-input-state")
    baseline_tip = imported.stdout.decode().strip() if imported.returncode == 0 else head
    before = named_entries(git, baseline_tip, state_inputs)
    incoming = named_entries(git, tip, inputs)
    missing = set(public_inputs) - incoming.keys()
    if missing:
        raise IntegrityError("published inventory names absent input", tuple(sorted(missing)))
    git.prime(head, incoming.keys() | before.keys())
    for path in incoming.keys() | before.keys():
        mode, kind, oid = incoming.get(path, before.get(path, ("", "", "")))
        if mode != "100644" or kind != "blob":
            raise IntegrityError("published input is not a plain data file", (path,))
        baseline = git.entry(head, path)
        if git.index_entry(path) != baseline:
            raise IntegrityError("published input has foreign staged changes", (path,))
        target = safe_file(repo, path, exists=False)
        if not target.exists():
            continue
        local = target.read_bytes()
        if path in incoming and local == git.blob(oid, fetches=True):
            continue
        if hashlib.sha256(local).hexdigest() == known.get(path):
            continue
        imported_entry = before.get(path)
        if imported_entry is not None and local == git.blob(imported_entry[2], fetches=True):
            continue
        if baseline is None or local != git.blob(baseline.oid, fetches=True):
            raise IntegrityError("published input has foreign local changes", (path,))
    materialize(git, tip, inputs, repo)
    for path in before.keys() - incoming.keys():
        safe_file(repo, path, exists=False).unlink(missing_ok=True)
    git.git("update-ref", "refs/worktree/publication-input-state", tip)


def main(argv: list[str] | None = None, *, story_service: StoryClustering | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] == "published-inputs":
        parser = argparse.ArgumentParser(
            description="Read the published inventory's named build inputs"
        )
        parser.add_argument("action")
        parser.add_argument("--tip", required=True)
        tip = parser.parse_args(args).tip
        published_inputs(Path.cwd(), tip)
        return 0
    if args and args[0] == "run":
        if len(args) > 1 and args[1] == "assemble" and story_service is None:
            raise ValueError("Digest publication requires the job-owned story services")
        return run(args[1:], story_service=story_service)
    if args and args[0] == "measure":
        return measure(args[1:])
    if args and args[0] == "close-serving":
        return close_serving(args[1:])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=tuple(VERBS))
    parser.add_argument("--date", required=True)
    parser.add_argument("--execution", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--shard", default="0")
    parser.add_argument(
        "--selected-articles", type=Path,
        help="The planner's selected-articles.json, which assembly publishes the plan of.",
    )
    parsed = parser.parse_args(args)
    try:
        plan = None
        if parsed.job == "assemble":
            if story_service is None:
                raise ValueError("Digest publication requires the job-owned story services")
            if parsed.selected_articles is None:
                raise ValueError("assembly publication reads the planner's --selected-articles")
            plan = read_selected_input(parsed.selected_articles).plan
        return land(
            repo=Path.cwd(), identity=identify(args, job=parsed.job), date=parsed.date,
            plan=plan, story_service=story_service,
        ).exit_code
    except (OSError, ValueError, RuntimeError) as error:
        print(f"publication integrity refused: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
