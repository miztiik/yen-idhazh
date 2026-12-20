"""Which authenticated download and native seal belong to this digest attempt?"""

from __future__ import annotations

from typing import ClassVar, Final, Literal

from pydantic import field_validator

from idhazh.contracts.article_corpus import GitSha, UtcDay
from idhazh.contracts.base import ChangelogEntry, Contract, Sha256
from idhazh.contracts.file_envelope import WriterIdentity

CORPUS_HANDOFF_PATH: Final = "backend/var/corpus-handoff.json"


class CorpusHandoff(Contract):
    __schema_stem__ = "corpus-handoff"
    __require_explicit_version__ = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-06",
            change="Bind authenticated worker downloads and native evidence to one digest attempt.",
            why="Date-only worker filenames cannot prove their producing attempt.",
        ),
    )
    version: Literal["2026-12-06"]
    identity: WriterIdentity
    digest_date: UtcDay
    trigger: Literal["scheduled", "manual"]
    source_tip: GitSha
    input_root: str | None
    input_hashes: dict[str, Sha256]
    input_fault: Literal["invalid_input"] | None = None
    scratch_root: str
    seal_sha256: Sha256 | None = None

    @field_validator("input_root", "scratch_root")
    @classmethod
    def private_path(cls, value: str | None) -> str | None:
        if value is not None:
            if (
                not value.startswith("backend/var/")
                or any(part in {"", ".", "..", ".git"} for part in value.split("/"))
                or any(char in value for char in "\\:\n\r")
            ):
                raise ValueError("corpus handoff must remain invocation-private")
        return value

    @field_validator("input_hashes")
    @classmethod
    def flat_articles(cls, value: dict[str, str]) -> dict[str, str]:
        for name in value:
            if any(char in name for char in "/\\:\n\r") or not name.endswith(".article.json"):
                raise ValueError("corpus input names must be flat Article files")
        return value
