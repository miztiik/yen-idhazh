"""Invoke native harvesting once from a verified download, retaining only its completed seal."""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from idhazh.contracts.article_corpus import (
    ArticleCorpusSeal,
    ArticleCorpusSnapshot,
    CorpusObservation,
)
from idhazh.contracts.corpus_handoff import CORPUS_HANDOFF_PATH, CorpusHandoff
from idhazh.corpus_location import MANIFEST_NAME, SETTINGS_FILE, require_corpus_root
from idhazh.telemetry import task_probe
from utilities import digest_performance
from utilities.publication_git import Repository
from utilities.publication_inputs import materialize
from utilities.publication_request import IntegrityError, safe_file
from utilities.read_article_corpus import (
    CorpusReadLimits,
    part_path,
    read_corpus_evidence,
    read_snapshot,
)

LOG = logging.getLogger(__name__)
NATIVE_TASK = (
    Path(__file__).resolve().parents[2] / "services/harvest-corpus/src/run-digest-corpus-task.ts"
)


def invoke(repo: Path, handoff: CorpusHandoff) -> int:
    settings = json.loads((repo / "config" / SETTINGS_FILE).read_bytes())
    dataset_root = require_corpus_root(settings)
    limits = CorpusReadLimits.model_validate(settings)
    if handoff.input_fault is not None:
        observation = CorpusObservation(
            version="2026-12-06",
            run_id=handoff.identity.run_id,
            attempt=handoff.identity.attempt,
            git_sha=handoff.identity.git_sha,
            digest_date=handoff.digest_date,
            trigger=handoff.trigger,
            observed_at_utc=datetime.now(UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            status="failed",
            input_coverage="unknown",
            fault_reason="invalid_input",
        )
        seal = ArticleCorpusSeal(
            version="2026-12-06",
            observation=observation,
            baseline_manifest_sha256=None,
            update=None,
        )
        target = safe_file(repo, f"{handoff.scratch_root}/seal.json", exists=False)
        target.parent.mkdir(parents=True, exist_ok=False)
        target.write_text(seal.to_json(), encoding="utf-8")
        LOG.warning("Corpus input provenance refused; no Article was submitted")
    else:
        if handoff.input_root is not None:
            for name, expected in handoff.input_hashes.items():
                data = read_corpus_evidence(
                    repo, f"{handoff.input_root}/{name}", settings["max_input_bytes"]
                )
                if hashlib.sha256(data).hexdigest() != expected:
                    raise IntegrityError("downloaded corpus Article changed before handoff")
        git = Repository(repo)
        source = git.fetch()
        manifest_path = f"{dataset_root}/{MANIFEST_NAME}"
        entry = git.entry(source, manifest_path)
        if entry is None or entry.mode != "100644":
            raise IntegrityError("native corpus requires its committed manifest")
        git.parents_safe(source, manifest_path)
        if int(git.git("cat-file", "-s", entry.oid, fetches=True)) > limits.max_snapshot_bytes:
            raise IntegrityError("corpus manifest exceeds its configured bound")
        manifest_bytes = git.blob(entry.oid, fetches=True)
        manifest = ArticleCorpusSnapshot.model_validate_json(manifest_bytes)
        if len(manifest_bytes) + sum(
            part.bytes for part in manifest.parts
        ) > limits.max_snapshot_bytes or any(
            part.bytes > limits.max_part_bytes for part in manifest.parts
        ):
            raise IntegrityError("corpus snapshot exceeds its configured bounds")
        parts = tuple(f"{dataset_root}/{part_path(part.sha256)}" for part in manifest.parts)
        for part, path in zip(manifest.parts, parts, strict=True):
            git.parents_safe(source, path)
            held = git.entry(source, path)
            if held is None or held.mode != "100644":
                raise IntegrityError("corpus part is absent or not a plain file")
            if int(git.git("cat-file", "-s", held.oid, fetches=True)) != part.bytes:
                raise IntegrityError("corpus part size differs from its manifest")
        snapshot_root = f"{handoff.scratch_root}-baseline"
        materialize(
            git,
            source,
            (manifest_path, *parts),
            repo / snapshot_root,
        )
        snapshot = f"{snapshot_root}/{dataset_root}"
        read_snapshot(
            manifest_bytes,
            lambda path, limit: read_corpus_evidence(repo / snapshot, path, limit),
            limits,
        )
        handoff = handoff.model_copy(update={"source_tip": source})
        safe_file(repo, CORPUS_HANDOFF_PATH, exists=True).write_text(
            handoff.to_json(), encoding="utf-8"
        )
        bun = shutil.which("bun")
        if bun is None:
            raise FileNotFoundError("native corpus runtime is unavailable")
        command = [
            bun,
            "run",
            "--no-install",
            str(NATIVE_TASK),
            "--run",
            handoff.identity.run_id,
            "--attempt",
            str(handoff.identity.attempt),
            "--commit",
            handoff.identity.git_sha,
            "--date",
            handoff.digest_date,
            "--trigger",
            handoff.trigger,
            "--snapshot",
            snapshot,
            "--scratch",
            handoff.scratch_root,
        ]
        if handoff.input_root is not None:
            command.extend(("--input", handoff.input_root))
        server = json.loads((repo / "config/hono-server.json").read_bytes())
        timeout = (
            settings["operation_timeout_ms"]
            + settings["body_read_timeout_ms"]
            + sum(server["supervision"].values())
        ) / 1000
        done = subprocess.run(command, cwd=repo, check=False, timeout=timeout)
        if done.returncode:
            LOG.warning("Native corpus invocation refused; checking its terminal evidence")
    data = read_corpus_evidence(
        repo, f"{handoff.scratch_root}/seal.json", limits.max_snapshot_bytes
    )
    verified = ArticleCorpusSeal.model_validate_json(data)
    handoff = handoff.model_copy(update={"seal_sha256": hashlib.sha256(data).hexdigest()})
    safe_file(repo, CORPUS_HANDOFF_PATH, exists=True).write_text(
        handoff.to_json(), encoding="utf-8"
    )
    return 1 if verified.observation.status == "failed" else 0


def run(repo: Path) -> int:
    settings = json.loads((repo / "config" / SETTINGS_FILE).read_bytes())
    limits = CorpusReadLimits.model_validate(settings)
    handoff = CorpusHandoff.model_validate_json(
        read_corpus_evidence(repo, CORPUS_HANDOFF_PATH, limits.max_snapshot_bytes)
    )
    identity, day = handoff.identity, handoff.digest_date
    opening = digest_performance.read_opening(repo, identity, day)
    with task_probe.profile(
        task_probe.Recording.for_job(repo, opening),
        digest_performance.task_file(identity, "harvest-corpus", day),
        digest_performance.bundle(repo, identity),
    ) as observation:
        result = invoke(repo, handoff)
        if result:
            observation.outcome = "error"
        return result


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    try:
        raise SystemExit(run(Path.cwd()))
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError):
        LOG.warning("Optional corpus invocation unavailable; mandatory digest remains unchanged")
        raise SystemExit(1) from None
