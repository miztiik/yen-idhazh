"""How do WORK and ASSEMBLE publish only their completed, declared outputs?"""

from __future__ import annotations

import argparse
import dataclasses
import hashlib
import http.client
import json
import os
import shutil
import sys
import tempfile
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import AbstractContextManager, contextmanager, nullcontext
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Final
from urllib.parse import urlsplit
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pydantic import BaseModel, ConfigDict, Field

from idhazh import completed_writes, config, run_context, telemetry
from idhazh.contracts.base import SHA256_PATTERN, ServerJob
from idhazh.contracts.digest_day import DigestItem, DigestLead, EarlierStory
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.story_cluster_identity import CandidateClusterIds
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.contracts.task_performance import TaskPerformanceOutcome
from idhazh.contracts.top_stories_selection import (
    TopStoriesSelectionResult,
    watchlist_and_policy_payloads,
)
from idhazh.ledger import paths as ledger_paths
from idhazh.ledger import staging
from idhazh.read_selected_articles import read_selected_input
from idhazh.stages.assemble import (
    PreparedStoryDay,
    ProjectedStoryFields,
    SettledStoryClusterState,
    StoryDayContext,
    StoryDayPreparer,
)
from idhazh.telemetry import machine_api, machine_evidence, task_probe
from idhazh.telemetry.digest_processes import DigestWorkProcesses
from utilities import digest_performance, machine_task, model_runtime, publication_evidence
from utilities.publication_conflict import capture_publication_delta, replay_publication_delta
from utilities.publication_git import Repository
from utilities.publication_inputs import materialize, named_entries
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
ASSEMBLE_STORY_DAY_VERSION: Final = "2026-12-10"
ASSEMBLE_STORY_DAY_PATH: Final = f"/api/{ASSEMBLE_STORY_DAY_VERSION}/assemble-story-day"
RECORD_STORY_CLUSTERS_PATH: Final = f"/api/{ASSEMBLE_STORY_DAY_VERSION}/record-story-clusters"
CLUSTER_LEASE_HEADER: Final = "x-cluster-stories-lease"
CLUSTER_SETTINGS_FILE: Final = "cluster-stories/settings.json"
HONO_SERVER_CONFIG: Final = "hono-server.json"
TOP_STORIES_LISTENER_MAP_VERSION: Final = "2026-12-19"
_LOOPBACK_HOSTS: Final = frozenset({"127.0.0.1", "::1"})


class _StoryServicesBindingPayload(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)

    version: str = Field(pattern=r"^2026-12-10$")
    cluster_origin: str
    cluster_pid: int = Field(gt=0)
    lease: str = Field(pattern=r"^(?:[0-9a-f]{2}){16,}$", repr=False)
    recipe_sha256: str = Field(pattern=SHA256_PATTERN)
    window_hours: float = Field(gt=0, allow_inf_nan=False)
    max_lifecycle_entries: int = Field(gt=0)
    request_timeout_ms: int = Field(gt=0)
    max_response_bytes: int = Field(gt=0)
    top_stories_origin: str


def _parse_loopback_origin(origin: str) -> tuple[str, int]:
    parsed = urlsplit(origin)
    port = parsed.port
    hostname = parsed.hostname
    if (
        parsed.scheme != "http"
        or hostname not in _LOOPBACK_HOSTS
        or port is None
        or not (1 <= port <= 65535)
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path != ""
        or parsed.query != ""
        or parsed.fragment != ""
    ):
        raise ValueError("story services origin must be bare http loopback host:port")
    return hostname, port


def _committed_cluster_origin(config_dir: Path) -> str:
    raw: Any = json.loads((config_dir / CLUSTER_SETTINGS_FILE).read_text(encoding="utf-8"))
    listener = raw["host"]["listener"]
    host = listener["host"]
    port = listener["port"]
    if (
        not isinstance(host, str)
        or host not in _LOOPBACK_HOSTS
        or not isinstance(port, int)
        or isinstance(port, bool)
        or not (1 <= port <= 65535)
    ):
        raise ValueError("cluster-stories host.listener must declare a loopback host and port")
    rendered = f"[{host}]" if ":" in host else host
    return f"http://{rendered}:{port}"


def committed_top_stories_origin(config_dir: Path = config.DEFAULT_CONFIG_DIR) -> str:
    """Read and validate the Top stories listener from the current committed map."""
    raw: Any = json.loads((config_dir / HONO_SERVER_CONFIG).read_text(encoding="utf-8"))
    return _top_stories_origin_from_map(raw)


def _top_stories_origin_from_map(raw: Any) -> str:
    if raw["version"] != TOP_STORIES_LISTENER_MAP_VERSION:
        raise ValueError("Top stories requires the current listener map")
    listener = raw["listeners"]["top-stories"]
    hostname = listener["hostname"]
    port = listener["port"]
    if (
        not isinstance(hostname, str)
        or hostname not in _LOOPBACK_HOSTS
        or not isinstance(port, int)
        or isinstance(port, bool)
        or not (1 <= port <= 65535)
    ):
        raise ValueError("listeners.top-stories must declare a loopback hostname and port")
    rendered = f"[{hostname}]" if ":" in hostname else hostname
    return f"http://{rendered}:{port}"


def _utc_iso(instant: datetime) -> str:
    if instant.utcoffset() != timedelta(0):
        raise ValueError("story service instants must be aware UTC")
    return instant.isoformat().replace("+00:00", "Z")


class StoryServicesClient:
    """Thin loopback HTTP client for the supervisor-owned `assemble-story-day` operation."""

    def __init__(
        self,
        repo: Path,
        binding: _StoryServicesBindingPayload,
        *,
        service_root: Path | None = None,
    ) -> None:
        self.repo = repo.resolve(strict=True)
        self.service_root = (
            service_root.resolve(strict=True) if service_root is not None else self.repo
        )
        self.binding = binding
        self._host, self._port = _parse_loopback_origin(binding.cluster_origin)
        _parse_loopback_origin(binding.top_stories_origin)

    @classmethod
    def from_binding_file(
        cls,
        repo: Path,
        binding_relpath: str | Path,
        *,
        config_dir: Path | None = None,
        service_root: Path | None = None,
        allow_ephemeral_loopback: bool = False,
    ) -> StoryServicesClient:
        resolved_repo = repo.resolve(strict=True)
        var_root = (resolved_repo / "backend" / "var").resolve(strict=True)
        raw_rel = Path(binding_relpath)
        if raw_rel.is_absolute() or ".." in raw_rel.parts:
            raise ValueError("story services binding path must be relative inside backend/var")
        current = resolved_repo
        for part in raw_rel.parts:
            current = current / part
            if current.is_symlink():
                raise ValueError("story services binding path must not traverse symlinks")
        resolved_file = current.resolve(strict=True)
        if not resolved_file.is_relative_to(var_root) or not resolved_file.is_file():
            raise ValueError("story services binding must be a regular file inside backend/var")
        binding = _StoryServicesBindingPayload.model_validate_json(resolved_file.read_bytes())
        cfg_dir = config_dir if config_dir is not None else resolved_repo / "config"
        if not allow_ephemeral_loopback:
            if binding.cluster_origin != _committed_cluster_origin(cfg_dir):
                raise ValueError("cluster_origin does not match committed cluster-stories settings")
            if binding.top_stories_origin != committed_top_stories_origin(cfg_dir):
                raise ValueError("top_stories_origin does not match committed hono-server.json")
        return cls(resolved_repo, binding, service_root=service_root)

    @property
    def window_hours(self) -> float:
        return self.binding.window_hours

    @property
    def recipe_sha256(self) -> str:
        return self.binding.recipe_sha256

    def _post_json(
        self, path: str, payload: Mapping[str, object], *, deadline: float | None
    ) -> dict[str, Any]:
        timeout_seconds = self.binding.request_timeout_ms / 1000.0
        if deadline is not None:
            timeout_seconds = min(timeout_seconds, deadline - time.monotonic())
            if timeout_seconds <= 0:
                raise TimeoutError("No publication time remains for the story-day request")

        body_bytes = json.dumps(payload).encode("utf-8")
        connection = http.client.HTTPConnection(self._host, self._port, timeout=timeout_seconds)
        try:
            connection.request(
                "POST",
                path,
                body=body_bytes,
                headers={
                    CLUSTER_LEASE_HEADER: self.binding.lease,
                    "Content-Type": "application/json",
                    "Accept-Encoding": "identity",
                },
            )
            with connection.getresponse() as response:
                if 300 <= response.status < 400:
                    raise RuntimeError("Cluster story-day redirects are forbidden")
                if (
                    response.getheader("Cache-Control") != "no-store"
                    or response.getheader("Content-Encoding", "identity") != "identity"
                ):
                    raise RuntimeError("Cluster story-day response transport was refused")
                raw = response.read(self.binding.max_response_bytes + 1)
                status = response.status
        finally:
            connection.close()

        if len(raw) > self.binding.max_response_bytes:
            raise RuntimeError("Cluster story-day response exceeds its bound")
        if status != 200:
            refusal = json.loads(raw.decode("utf-8"))
            raise RuntimeError(f"Cluster story-day refused request: {refusal.get('code')}")
        decoded = json.loads(raw.decode("utf-8"))
        if not isinstance(decoded, dict):
            raise RuntimeError("Cluster story-day reply must be a JSON object")
        return decoded

    def prepare_story_day(
        self,
        *,
        date: str,
        generated_at: str,
        now: datetime,
        prepared_cutoff: datetime | None,
        publish: bool,
        accepted_base: str,
        source_delivery: str,
        base_dir: Path,
        published_window_days: int,
        items: Sequence[DigestItem],
        fresh_item_ids: Sequence[str],
        desk_names: Mapping[str, str],
        settings: config.Settings,
        deadline: float | None,
    ) -> PreparedStoryDay:
        base_rel = base_dir.resolve(strict=True).relative_to(self.service_root).as_posix()
        if not base_rel.startswith("backend/var/"):
            raise ValueError("base_dir must reside inside backend/var")
        top_stories_block: dict[str, object] | None = None
        if settings.app.assemble.top_stories_api.enabled:
            watchlist_entries, policy = watchlist_and_policy_payloads(
                watchlist=settings.watchlist,
                ui=settings.app.ui,
                placement=settings.app.placement,
            )
            top_stories_block = {
                "generated_at": generated_at,
                "watchlist": [entry.model_dump(mode="json") for entry in watchlist_entries],
                "desk_names": dict(desk_names),
                "policy": policy.model_dump(mode="json"),
                "request_timeout_ms": max(
                    1, round(settings.app.assemble.top_stories_api.request_timeout_seconds * 1000)
                ),
                "max_response_bytes": settings.app.assemble.top_stories_api.max_response_bytes,
            }
        payload = {
            "version": ASSEMBLE_STORY_DAY_VERSION,
            "date": date,
            "now": _utc_iso(now),
            "prepared_cutoff": _utc_iso(prepared_cutoff) if prepared_cutoff is not None else None,
            "publish": publish,
            "accepted_base": accepted_base,
            "source_delivery": source_delivery,
            "base_dir": base_rel,
            "published_window_days": published_window_days,
            "items": [
                {
                    "item_id": item.item_id,
                    "vertical": item.vertical,
                    "section_id": (
                        item.section_id
                        if item.has_content_labels
                        else item.desk or item.vertical
                    ),
                    "source_url": str(item.source_url),
                    "source_id": item.source_id,
                    "source_name": item.source_name,
                    "title": item.title,
                    "summary": item.summary,
                    "published_at": item.published_at,
                    "time_source": (
                        item.time_source.value if item.time_source is not None else None
                    ),
                    "band": item.band.value,
                    "truncated": item.truncated,
                    "rank_score": item.rank_score,
                    "introduced_by_run": item.introduced_by_run,
                    "carried_by": item.carried_by,
                    "article_kind": item.article_kind,
                    "source_kind": item.source_kind,
                    "same_story_as": item.same_story_as,
                    "also_covered_by": item.also_covered_by,
                    "also_ran_earlier": [
                        earlier.model_dump(mode="json") for earlier in item.also_ran_earlier
                    ],
                }
                for item in items
            ],
            "fresh_item_ids": list(fresh_item_ids),
            "top_stories": top_stories_block,
        }
        decoded = self._post_json(ASSEMBLE_STORY_DAY_PATH, payload, deadline=deadline)
        if (
            decoded.get("version") != ASSEMBLE_STORY_DAY_VERSION
            or decoded.get("date") != date
            or decoded.get("recipe", {}).get("recipe_sha256") != self.binding.recipe_sha256
        ):
            raise RuntimeError("Prepared story day reply differs from its admitted request")

        projected = {
            entry["item_id"]: ProjectedStoryFields(
                item_id=entry["item_id"],
                same_story_as=entry["same_story_as"],
                also_covered_by=entry["also_covered_by"],
                also_ran_earlier=tuple(
                    EarlierStory.model_validate(earlier) for earlier in entry["also_ran_earlier"]
                ),
            )
            for entry in decoded["projected_items"]
        }
        if [item.item_id for item in items] != [
            entry["item_id"] for entry in decoded["projected_items"]
        ]:
            raise RuntimeError("Prepared story day item order differs from request")

        settled_raw = decoded["candidate_cluster_state"]
        settled_state = (
            None
            if settled_raw is None
            else SettledStoryClusterState(
                accepted_base=settled_raw["accepted_base"],
                source_delivery=settled_raw["source_delivery"],
                recipe_sha256=settled_raw["recipe_sha256"],
                max_lifecycle_entries=int(settled_raw["max_lifecycle_entries"]),
                observation_revision=int(settled_raw["observation_revision"]),
                previous=(
                    None
                    if settled_raw["previous"] is None
                    else StoryClustersRow.model_validate_json(json.dumps(settled_raw["previous"]))
                ),
                candidate=CandidateClusterIds.model_validate_json(
                    json.dumps(settled_raw["candidate"])
                ),
                grouping_eligible_item_ids=tuple(settled_raw["grouping_eligible_item_ids"]),
                rollup=(
                    dict(settled_raw["rollup"])
                    if isinstance(settled_raw.get("rollup"), dict)
                    else None
                ),
            )
        )
        top_obs_raw = decoded["top_stories_observations"]
        top_obs = (
            None
            if top_obs_raw is None
            else TopStoriesSelectionResult.model_validate_json(json.dumps(top_obs_raw))
        )
        return PreparedStoryDay(
            same_story_floor_applied=float(decoded["same_story_floor_applied"]),
            projected_items=projected,
            leads=tuple(DigestLead.model_validate(lead) for lead in decoded["leads"]),
            candidate_cluster_state=settled_state,
            top_stories_observations=top_obs,
        )

    def record_story_clusters(
        self,
        *,
        state: Path,
        digest_json: str,
        settled: SettledStoryClusterState,
        identity: WriterIdentity,
        reuse_draft: bool,
        deadline: float | None,
    ) -> Path | None:
        state_resolved = state.resolve()
        state_rel = state_resolved.relative_to(self.service_root).as_posix()
        if state_rel != "state" and not state_rel.startswith("backend/var/"):
            raise ValueError("state_dir must be state or reside inside backend/var")
        payload: dict[str, object] = {
            "version": ASSEMBLE_STORY_DAY_VERSION,
            "state_dir": state_rel,
            "digest_json": digest_json,
            "candidate": settled.candidate.model_dump(mode="json"),
            "previous": (
                settled.previous.model_dump(mode="json") if settled.previous is not None else None
            ),
            "recipe_sha256": settled.recipe_sha256,
            "identity": identity.model_dump(mode="json"),
            "max_lifecycle_entries": settled.max_lifecycle_entries,
            "completed_item_ids": sorted(settled.grouping_eligible_item_ids),
            "rollup": dict(settled.rollup) if settled.rollup is not None else None,
            "reuse_draft": reuse_draft,
        }
        decoded = self._post_json(RECORD_STORY_CLUSTERS_PATH, payload, deadline=deadline)
        if decoded.get("version") != ASSEMBLE_STORY_DAY_VERSION:
            raise RuntimeError("Record story clusters reply version mismatch")
        status = decoded.get("status")
        if status in {"unchanged", "skipped"}:
            return None
        if status not in {"written", "reused"}:
            raise RuntimeError("Record story clusters returned an unknown status")
        state_rel_path = decoded.get("state_rel_path")
        expected_sha256 = decoded.get("sha256")
        if not isinstance(state_rel_path, str) or not isinstance(expected_sha256, str):
            raise RuntimeError("Record story clusters omitted its file receipt")
        if Path(state_rel_path).is_absolute() or ".." in Path(state_rel_path).parts:
            raise ValueError("story-clusters output path is invalid")
        written_resolved = (state_resolved / state_rel_path).resolve(strict=True)
        raw_root_resolved = ledger_paths.raw_root(
            state_resolved.resolve(strict=True), LedgerName.STORY_CLUSTERS
        ).resolve(strict=True)
        if not written_resolved.is_relative_to(raw_root_resolved) or not written_resolved.is_file():
            raise ValueError("story-clusters output escaped its raw ledger root")
        data = written_resolved.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected_sha256:
            raise ValueError("story-clusters output bytes disagree with the TypeScript receipt")
        returned = state / state_rel_path
        completed_writes.record(returned, data)
        return returned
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


@contextmanager
def story_day_context(
    repo: Path,
    date: str,
    settings: config.Settings,
    service: StoryDayPreparer,
    *,
    publish: bool = True,
) -> Iterator[StoryDayContext]:
    """Materialize only committed Git-base inputs into backend/var, never worktree drafts."""
    from utilities import digest_assemble

    git = Repository(repo)
    source = _source_revision(git, git.git("rev-parse", "HEAD").strip())
    now = datetime.now(UTC)
    workspace = repo / "backend" / "var"
    workspace.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=workspace, prefix="story-base-") as directory:
        scratch = Path(directory)
        digest_assemble.materialize_story_base(
            git,
            source,
            date=date,
            now=now,
            settings=settings,
            window_hours=service.window_hours,
            target=scratch,
            publish=publish,
        )
        yield StoryDayContext(
            preparer=service,
            accepted_base=source,
            base_dir=scratch,
            now=now,
            publish=publish,
        )


def run(args: list[str], *, story_service: StoryDayPreparer | None = None) -> int:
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
        context_manager = (
            story_day_context(config.REPO_ROOT, date, config.load(), story_service)
            if verb == "assemble" and story_service is not None
            else nullcontext(None)
        )
        with (
            profile as observation,
            (work_window or nullcontext()),
            completed_writes.collect() as writes,
            context_manager as clustering,
        ):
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
    story_service: StoryDayPreparer | None = None,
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
    story_service: StoryDayPreparer | None = None,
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


def _pop_story_services_binding(args: list[str]) -> tuple[list[str], str | None]:
    remaining: list[str] = []
    binding: str | None = None
    index = 0
    while index < len(args):
        token = args[index]
        if token == "--story-services-binding":
            if index + 1 >= len(args):
                raise ValueError("--story-services-binding requires a path")
            binding = args[index + 1]
            index += 2
            continue
        if token.startswith("--story-services-binding="):
            binding = token.split("=", 1)[1]
            index += 1
            continue
        remaining.append(token)
        index += 1
    return remaining, binding


def main(argv: list[str] | None = None, *, story_service: StoryDayPreparer | None = None) -> int:
    raw_args = list(sys.argv[1:] if argv is None else argv)
    try:
        args, binding_path = _pop_story_services_binding(raw_args)
        if story_service is None and binding_path is not None:
            story_service = StoryServicesClient.from_binding_file(Path.cwd(), binding_path)
    except (OSError, ValueError, RuntimeError) as error:
        print(f"publication integrity refused: {error}", file=sys.stderr)
        return 2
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
