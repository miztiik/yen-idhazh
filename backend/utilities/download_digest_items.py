"""Download worker artifacts once, separating current-attempt Articles from assembly inputs."""

from __future__ import annotations

import argparse
import hashlib
import logging
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Literal
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pydantic import ConfigDict, TypeAdapter

from idhazh.contracts.base import Model, Timestamp
from idhazh.contracts.corpus_handoff import CorpusHandoff
from utilities.digest_publish import identify
from utilities.digest_recovery_download import Artifact, api, pages
from utilities.digest_recovery_inputs import unpack
from utilities.prepare_corpus_publication import HANDOFF
from utilities.publication_git import Repository
from utilities.publication_request import IntegrityError, safe_file

LOG = logging.getLogger(__name__)


class WorkJob(Model):
    model_config = ConfigDict(extra="ignore")
    name: str
    started_at: Timestamp | None
    completed_at: Timestamp | None
    status: str


def current_artifact(
    artifact: Artifact,
    jobs: list[WorkJob],
    *,
    execution: int,
    commit: str,
) -> bool:
    match = re.fullmatch(r"items-([0-9]+)", artifact.name)
    matching = [job for job in jobs if match and job.name == f"work ({match[1]})"]
    return (
        len(matching) == 1
        and artifact.workflow_run.id == execution
        and artifact.workflow_run.head_sha == commit
        and not artifact.expired
        and matching[0].status == "completed"
        and matching[0].started_at is not None
        and matching[0].completed_at is not None
        and matching[0].started_at <= artifact.created_at <= matching[0].completed_at
    )


def download(
    repo: Path, *, date: str, execution: str, commit: str, trigger: Literal["scheduled", "manual"]
) -> None:
    identity = identify(
        ["--date", date, "--execution", execution, "--commit", commit, "--shard", "0"],
        job="assemble",
    )
    repository = os.environ["GITHUB_REPOSITORY"]
    artifacts = TypeAdapter(list[Artifact]).validate_python(
        pages(repository, f"actions/runs/{execution}/artifacts", "artifacts"),
    )
    jobs: list[WorkJob] = []
    fault: Literal["invalid_input"] | None = None
    try:
        jobs = TypeAdapter(list[WorkJob]).validate_python(
            pages(
                repository,
                f"actions/runs/{execution}/attempts/{identity.attempt}/jobs",
                "jobs",
            )
        )
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError):
        fault = "invalid_input"
        LOG.warning("Corpus provenance unavailable; assembly still uses its worker download")
    merged: dict[str, bytes] = {}
    articles: dict[str, bytes] = {}
    current_groups = 0
    older_groups = 0
    for artifact in sorted(artifacts, key=lambda row: (row.created_at, row.id)):
        if not re.fullmatch(r"items-[0-9]+", artifact.name):
            continue
        if artifact.expired or artifact.workflow_run.id != int(execution):
            raise IntegrityError("worker artifact is expired or from another run")
        archive = api(repository, f"actions/artifacts/{artifact.id}/zip")
        if f"sha256:{hashlib.sha256(archive).hexdigest()}" != artifact.digest:
            raise IntegrityError("worker artifact checksum differs from platform evidence")
        files = unpack(archive)
        merged.update(files)
        if current_artifact(artifact, jobs, execution=int(execution), commit=commit):
            current_groups += 1
            for name, data in files.items():
                if not name.endswith(".article.json"):
                    continue
                if name in articles:
                    fault = "invalid_input"
                articles[name] = data
        else:
            # Assembly may retain its old worker data; corpus never treats it as this attempt.
            older_groups += 1
    if older_groups and not current_groups:
        fault = "invalid_input"
    items = f"backend/var/run/{date}/items"
    for name, data in merged.items():
        target = safe_file(repo, f"{items}/{name}", exists=False)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    input_root = f"backend/var/corpus-input-{uuid4().hex}" if articles and fault is None else None
    if input_root:
        for name, data in articles.items():
            target = safe_file(repo, f"{input_root}/{name}", exists=False)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
    handoff = CorpusHandoff(
        version="2026-12-06",
        identity=identity,
        digest_date=date,
        trigger=trigger,
        source_tip=Repository(repo).git("rev-parse", "HEAD").strip(),
        input_root=input_root,
        input_hashes={name: hashlib.sha256(data).hexdigest() for name, data in articles.items()}
        if input_root
        else {},
        input_fault=fault,
        scratch_root=f"backend/var/corpus-native-{uuid4().hex}",
    )
    target = safe_file(repo, HANDOFF, exists=False)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(handoff.to_json(), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--date", required=True)
    parser.add_argument("--execution", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--trigger", choices=("scheduled", "manual"), required=True)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    download(
        Path.cwd(),
        date=args.date,
        execution=args.execution,
        commit=args.commit,
        trigger=args.trigger,
    )
