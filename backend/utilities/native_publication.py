"""Deliver a producer's validated operations through one private native child."""

from __future__ import annotations

import json
import re
import subprocess
from dataclasses import asdict, dataclass, fields
from enum import StrEnum
from pathlib import Path
from typing import ClassVar

from pydantic import ConfigDict, TypeAdapter, ValidationError

from utilities.publication_identity import PublicationIdentityError, load_publication_identity
from utilities.publication_request import IntegrityError, PublicationRequest
from utilities.push_retry import PushRetry

_CLI = Path(__file__).resolve().parents[2] / "packages/data-delivery/src/land-completed-main-cli.ts"
_OBJECT_ID = re.compile(r"(?:[a-f0-9]{40}|[a-f0-9]{64})")


class Status(StrEnum):
    LANDED = "landed"
    ALREADY_ON_MAIN = "already-on-main"
    NO_CHANGES = "no-changes"
    STALE = "stale"
    LOST = "lost"
    INTEGRITY_REFUSED = "integrity-refused"
    REFUSED = "refused"
    PREPARATION_FAILURE = "preparation-failure"


@dataclass(frozen=True, slots=True)
class PublicationResult:
    __pydantic_config__: ClassVar[ConfigDict] = ConfigDict(extra="forbid")

    status: Status
    candidate: str | None = None
    base: str | None = None
    observed_tip: str | None = None
    push_count: int = 0
    refusal_paths: tuple[str, ...] = ()
    prepared: bool = False
    detail: str = ""

    @property
    def exit_code(self) -> int:
        if self.status is Status.INTEGRITY_REFUSED:
            return 2
        return (
            0
            if self.status
            in {
                Status.LANDED,
                Status.ALREADY_ON_MAIN,
                Status.NO_CHANGES,
            }
            else 1
        )


_RESULT = TypeAdapter(PublicationResult)
_RESULT_FIELDS = frozenset(field.name for field in fields(PublicationResult))


def _read_result(output: bytes) -> PublicationResult:
    result = _RESULT.validate_json(output, strict=True)
    if (
        _RESULT_FIELDS != json.loads(output).keys()
        or result.prepared
        or result.push_count < 0
        or (result.candidate is None) != (result.base is None)
        or (result.candidate is None) != (result.push_count == 0)
        or any(
            value is not None and not _OBJECT_ID.fullmatch(value)
            for value in (result.candidate, result.base, result.observed_tip)
        )
        or (
            result.status is Status.LANDED
            and (result.candidate is None or result.observed_tip is None)
        )
    ):
        raise ValueError("native delivery returned incomplete commit proof")
    return result


def publish_completed_main(
    request: PublicationRequest,
    *,
    repo: Path,
    retry: PushRetry,
    max_pushes: int | None = None,
) -> PublicationResult:
    """Start one child; a missing or ambiguous child result never permits a retry."""
    repo = repo.resolve()
    try:
        request.validate(repo)
        if request.prepare is not None or request.preparation_scopes or any(
            write.baseline_tip not in (None, request.source_tip)
            for write in request.writes.values()
        ):
            raise IntegrityError("native delivery requires one original source and no preparation")
        if max_pushes is not None and max_pushes < 1:
            raise IntegrityError("max_pushes must be positive")
        if not request.writes and not request.deletions:
            return PublicationResult(Status.NO_CHANGES)
    except IntegrityError as error:
        return PublicationResult(
            Status.INTEGRITY_REFUSED, refusal_paths=error.paths, detail=str(error)
        )
    except ValidationError:
        return PublicationResult(Status.INTEGRITY_REFUSED, detail="invalid producer identity")
    except OSError as error:
        return PublicationResult(Status.PREPARATION_FAILURE, detail=str(error))

    try:
        committer = load_publication_identity(repo).model_dump()
    except PublicationIdentityError as error:
        committer = {"unavailable": str(error)}
    authority = {
        "write_permissions": request.write_permissions,
        "delete_permissions": request.delete_permissions,
        "committer": committer,
        "retry": asdict(retry),
        "task_key": request.identity.task_key,
        **({"max_pushes": max_pushes} if max_pushes is not None else {}),
    }
    payload = {
        "authority": authority,
        "request": {
            "source_tip": request.source_tip,
            "message": request.message,
            "writes": [
                {
                    "path": path,
                    "sha256": write.sha256,
                    "immutable": write.immutable,
                    "baseline": None if write.baseline is None else asdict(write.baseline),
                }
                for path, write in request.writes.items()
            ],
            "deletions": [
                {"path": path, "baseline": asdict(delete.baseline)}
                for path, delete in request.deletions.items()
            ],
        },
    }
    try:
        child = subprocess.run(
            ["bun", "run", "--no-install", str(_CLI), str(repo), str(repo)],
            cwd=repo,
            input=json.dumps(payload).encode("utf-8"),
            stdout=subprocess.PIPE,
            check=False,
        )
    except OSError as error:
        return PublicationResult(
            Status.PREPARATION_FAILURE, detail=f"native delivery could not start: {error.strerror}"
        )
    if child.returncode:
        return PublicationResult(
            Status.REFUSED, detail=f"native delivery exited {child.returncode} without proof"
        )
    try:
        return _read_result(child.stdout)
    except ValueError:
        return PublicationResult(Status.REFUSED, detail="native delivery returned invalid proof")
