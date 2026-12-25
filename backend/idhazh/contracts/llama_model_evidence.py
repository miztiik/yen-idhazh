"""Read the serving owner's verified file identities from a retained Digest run."""

from __future__ import annotations

import re
from typing import Annotated, Final, Literal, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import CommitSha, Model, Sha256, Slug

COMPANION_PATH_PATTERN: Final = r"^[A-Za-z0-9][A-Za-z0-9._-]*(?:/[A-Za-z0-9][A-Za-z0-9._-]*)*$"
MODEL_REPOSITORY_PATTERN: Final = r"^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._-]*$"
WEIGHTS_FILE_PATTERN: Final = r"^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$"
NATIVE_FLAG_PATTERN: Final = r"^--?[A-Za-z0-9][A-Za-z0-9-]*$"
MAX_SAFE_JSON_INTEGER: Final = (1 << 53) - 1


class Sha256Identity(Model):
    kind: Literal["sha256"]
    digest: Sha256


class GitBlobIdentity(Model):
    kind: Literal["git-blob"]
    digest: CommitSha


class ObservedModelFile(Model):
    repo: str = Field(pattern=MODEL_REPOSITORY_PATTERN)
    file: str = Field(pattern=COMPANION_PATH_PATTERN)
    revision: CommitSha
    byte_count: int = Field(strict=True, gt=0, le=MAX_SAFE_JSON_INTEGER)
    content_id: Annotated[Sha256Identity | GitBlobIdentity, Field(discriminator="kind")]


class ObservedModelCompanion(ObservedModelFile):
    flag: str | None = Field(default=None, pattern=NATIVE_FLAG_PATTERN)


class ModelObservation(Model):
    """Compatibility copy of the native, ordered model observation."""

    version: Literal["2026-12-22"]
    models_file: str = Field(pattern=r"^models/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$")
    preset_sha256: Sha256
    model_id: Slug
    files: tuple[ObservedModelFile, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def _verify_ordered_sources(self) -> Self:
        weights = self.files[0]
        if (
            not re.fullmatch(WEIGHTS_FILE_PATTERN, weights.file)
            or weights.content_id.kind != "sha256"
        ):
            raise ValueError("the primary file must be GGUF weights with a SHA-256")
        revisions: dict[str, str] = {}
        paths = {file.file.lower() for file in self.files}
        if len(paths) != len(self.files):
            raise ValueError("model asset paths collide")
        for file in self.files:
            if revisions.setdefault(file.repo, file.revision) != file.revision:
                raise ValueError("one source repository moved during observation")
            segments = file.file.lower().split("/")
            if any("/".join(segments[:index]) in paths for index in range(1, len(segments))):
                raise ValueError("model asset paths collide")
        return self

    def companion_identities(self) -> tuple[tuple[str, str], ...]:
        """Only ordered file bytes, not source metadata, can move this comparison."""
        return tuple((file.content_id.kind, file.content_id.digest) for file in self.files[1:])
