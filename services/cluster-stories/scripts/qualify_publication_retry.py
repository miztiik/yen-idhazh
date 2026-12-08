"""Time the production Assembly retry against a disposable, file-only Git origin."""

import os
import shutil
import time
from collections.abc import Sequence
from pathlib import Path
from tempfile import TemporaryDirectory

from idhazh import assemble, completed_writes, config
from idhazh.atomic_write import write_atomic
from idhazh.contracts.base import ServerJob
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_plan import RunPlan
from idhazh.render.write import asset_relpath
from idhazh.similarity.assemble_story_clusters import StoryClustering
from utilities import digest_publish, publication_evidence
from utilities.publication_git import Repository
from utilities.publication_identity import git_identity_env, load_publication_identity
from utilities.publish_to_repo import Status, publish
from utilities.push_retry import DEFAULT_CONFIG, load_retry

PUBLIC = Path("frontend/public")
INVENTORY = PUBLIC / "publication.json"


def seed_archived_fragments(state: Path, day: DigestDay) -> list[Path]:
    """Recreate private replay inputs from the exact edition, including its corrections."""
    paths = []
    for run in day.runs:
        if run.run_id is None or run.completed_at is None:
            raise ValueError("The qualification digest must name each source delivery")
        items = [
            item.model_copy(update={
                "also_covered_by": None, "same_story_as": None, "also_ran_earlier": (),
                "updated_at": None, "updated_by_run": None,
            })
            for item in day.items if item.introduced_by_run == run.n
        ]
        fragment = DigestRunFragment(
            version=DigestRunFragment.schema_version(), date=day.date, run_id=run.run_id,
            completed_at=run.completed_at, items=items, verticals=[], items_planned=len(day.items),
            embeddings=day.embeddings if run.n == 1 else None,
        )
        path = assemble.fragment_path(state, date=day.date, run_id=run.run_id)
        write_atomic(path, fragment.to_json())
        paths.append(path)
    return paths


def qualify_retry(
    root: Path, day: DigestDay, earlier_dates: Sequence[str], service: StoryClustering,
) -> dict[str, object]:
    """Deliver to a fresh private origin only; never touch the checked-out history."""
    if os.environ.get("GIT_ALLOW_PROTOCOL") != "file":
        raise ValueError("Private qualification requires file-only Git transport")
    settings = config.load(root / "config")
    retry = load_retry(root / DEFAULT_CONFIG)
    code_revision = Repository(root).git("rev-parse", "HEAD").strip()
    run_id = day.runs[-1].run_id
    if run_id is None:
        raise ValueError("The qualification digest must identify its latest source delivery")
    plan = RunPlan(
        version=RunPlan.schema_version(), run_id=run_id, date=day.date,
        generated_at=day.runs[-1].at, shards=1,
    )
    identity = WriterIdentity(
        run_id=run_id, attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="qualification", git_sha=code_revision,
    )
    limits = retry.deadline_for(identity.task_key)
    with TemporaryDirectory(prefix="cluster-retry-") as directory:
        scratch = Path(directory)
        origin = scratch / "origin.git"
        Repository(scratch).git("init", "--quiet", "--bare", "--initial-branch=main", str(origin))
        repo = scratch / "candidate"
        repo.mkdir()
        git = Repository(repo)
        git.git("init", "--quiet", "--initial-branch=main")
        git.git("remote", "add", "origin", str(origin))
        author = git_identity_env(load_publication_identity(root))
        for path in (DEFAULT_CONFIG, Path("config/data-delivery.json")):
            (repo / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / path, repo / path)
        write_atomic(repo / INVENTORY, PublicationInventory(
            version=PublicationInventory.schema_version(), dates=[],
        ).to_json())
        git.git(
            "add", "--", DEFAULT_CONFIG.as_posix(), "config/data-delivery.json",
            INVENTORY.as_posix(),
        )
        git.git("commit", "--quiet", "-m", "Seed private publication base", extra_env=author)
        first = git.git("rev-parse", "HEAD").strip()

        # The winner adds the earlier editions and already-published visuals.
        parent_inputs = [
            assemble.day_dir(PUBLIC / "digest", date) / "digest.json" for date in earlier_dates
        ]
        parent_inputs.extend(
            PUBLIC / asset_relpath(day.date, item.item_id)
            for item in day.items if item.visual is not None and item.visual.data_path is not None
        )
        for path in parent_inputs:
            (repo / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / path, repo / path)
        git.git("add", "--", *(path.as_posix() for path in parent_inputs))
        git.git("commit", "--quiet", "-m", "Advance private publication base", extra_env=author)
        winner = git.git("rev-parse", "HEAD").strip()
        git.git("push", "--quiet", "origin", f"{winner}:refs/heads/main")
        # Only the private fixture moves; the draft is then rebuilt on the winner.
        git.git("switch", "--quiet", "--detach", first)

        digest = assemble.day_dir(PUBLIC / "digest", day.date) / "digest.json"
        with completed_writes.collect() as hashes:
            write_atomic(repo / digest, day.to_json())
            fragments = seed_archived_fragments(repo / "state", day)
        publication_evidence.save(repo, identity, "assemble", hashes)
        pending = digest_publish.request_for(
            repo=repo, identity=identity, date=day.date, source_plan=plan, settings=settings,
            story_service=service,
        )
        before = time.monotonic()
        outcome = publish(pending, repo=repo, retry=retry, max_pushes=1)
        elapsed = time.monotonic() - before
        verified = (
            outcome.status is Status.LANDED and outcome.prepared and outcome.base == winner
            and elapsed <= limits
        )
        if verified:
            accepted = Repository(scratch, git_dir=origin)
            observed = outcome.observed_tip or outcome.candidate
            if observed is None:
                raise RuntimeError("Private publication returned no verified tip")
            for fragment_path in fragments:
                relative = fragment_path.relative_to(repo).as_posix()
                entry = accepted.entry(observed, relative)
                if entry is None or accepted.blob(entry.oid) != fragment_path.read_bytes():
                    raise ValueError("Private publication changed completed fragment bytes")
    return {
        "retry_seconds": round(elapsed, 3), "limit_seconds": limits, "task": identity.task_key,
        "rebuilt_against_winner": outcome.prepared, "status": outcome.status,
        "private_push_verified": verified, "detail": outcome.detail,
    }
