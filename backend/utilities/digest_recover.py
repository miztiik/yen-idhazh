"""How can an offline legacy caller verify retained content and writer identities?"""

from __future__ import annotations

import dataclasses
import os
from contextlib import nullcontext
from pathlib import Path

from idhazh import completed_writes, config
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.run_plan import RunPlan
from idhazh.stages.assemble import StoryDayPreparer, stage_assemble
from utilities import digest_publish, publication_evidence
from utilities.digest_recovery_download import SourceRun
from utilities.digest_recovery_inputs import RestoredInputs
from utilities.publish_to_repo import PublicationResult


@dataclasses.dataclass(frozen=True)
class CheckedDay:
    """The day an offline caller supplies after checking its legacy outputs."""

    date: str


def assemble_outputs(
    repo: Path,
    plan: RunPlan,
    *,
    source: SourceRun,
    identity: WriterIdentity,
    settings: config.Settings,
    story_service: StoryDayPreparer | None = None,
    check_only: bool = False,
) -> None:
    """Keep content provenance on its source run; identify new writes as recovery execution."""
    with completed_writes.collect() as writes:
        try:
            context_manager = (
                digest_publish.story_day_context(
                    repo, plan.date, settings, story_service, publish=not check_only,
                )
                if story_service is not None
                else nullcontext(None)
            )
            with context_manager as clustering:
                stage_assemble(
                    plan,
                    settings=settings,
                    commit_sha=source.head_sha,
                    runner=(
                        "ubuntu-latest" if os.environ.get("GITHUB_ACTIONS") == "true" else "local"
                    ),
                    writer_identity=identity,
                    reuse_fragment=True,
                    clustering=clustering,
                )
        finally:
            publication_evidence.save(repo, identity, "assemble", writes)


def publish_outputs(
    repo: Path,
    restored: RestoredInputs,
    checked: CheckedDay,
    *,
    source: SourceRun,
    identity: WriterIdentity,
    story_service: StoryDayPreparer | None = None,
    settings: config.Settings | None = None,
) -> PublicationResult:
    """Deliver the checked day through the normal assemble request, marked as a recovery."""
    request = digest_publish.request_for(
        repo=repo,
        identity=identity,
        date=checked.date,
        plan=restored.plan,
        source_commit=source.head_sha,
        story_service=story_service,
        settings=settings,
    )
    return digest_publish.deliver(repo, request)
