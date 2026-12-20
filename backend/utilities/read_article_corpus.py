"""Verify the exact manifest-named clean article bytes in one bounded snapshot."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from pydantic import ConfigDict, PositiveInt

from idhazh.contracts.article_corpus import ArticleCorpusRow, ArticleCorpusSnapshot
from idhazh.contracts.base import Model
from idhazh.corpus_location import ACTIVE_DIR
from utilities.publication_request import IntegrityError, safe_file


class CorpusReadLimits(Model):
    model_config = ConfigDict(extra="ignore")
    max_part_bytes: PositiveInt
    max_snapshot_bytes: PositiveInt


@dataclass(frozen=True)
class VerifiedCorpus:
    manifest: ArticleCorpusSnapshot
    manifest_sha256: str
    rows: tuple[ArticleCorpusRow, ...]
    stored_bytes: int

    @property
    def newest_captured_at(self) -> str | None:
        if not self.rows:
            return None
        # Native readings retain the last row's spelling when instants are equal.
        return max(
            reversed(self.rows),
            key=lambda row: datetime.fromisoformat(row.captured_at.replace("Z", "+00:00")),
        ).captured_at


def part_path(digest: str) -> str:
    return f"{ACTIVE_DIR}/{digest}.jsonl"


def read_corpus_evidence(root: Path, path: str, limit: int) -> bytes:
    target = safe_file(root, path, exists=True)
    if target.stat().st_size > limit:
        raise IntegrityError("corpus evidence exceeds its configured bound")
    with target.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise IntegrityError("corpus evidence grew beyond its configured bound")
    return data


def read_snapshot(
    manifest_bytes: bytes,
    read: Callable[[str, int], bytes],
    limits: CorpusReadLimits,
) -> VerifiedCorpus:
    if len(manifest_bytes) > limits.max_snapshot_bytes:
        raise IntegrityError("corpus manifest exceeds the configured snapshot bound")
    manifest = ArticleCorpusSnapshot.model_validate_json(manifest_bytes)
    total = len(manifest_bytes)
    rows: list[ArticleCorpusRow] = []
    keys: set[str] = set()
    for part in manifest.parts:
        total += part.bytes
        if part.bytes > limits.max_part_bytes or total > limits.max_snapshot_bytes:
            raise IntegrityError("corpus parts exceed the configured byte bounds")
        data = read(part_path(part.sha256), part.bytes)
        if len(data) != part.bytes or hashlib.sha256(data).hexdigest() != part.sha256:
            raise IntegrityError("corpus part differs from its manifest")
        if not data.endswith(b"\n") or b"\r" in data:
            raise IntegrityError("corpus parts require exact LF bytes")
        held = [ArticleCorpusRow.model_validate_json(line) for line in data[:-1].split(b"\n")]
        if len(held) != part.rows:
            raise IntegrityError("corpus part row count differs")
        for row in held:
            if row.url_key in keys:
                raise IntegrityError("corpus keys must be distinct")
            keys.add(row.url_key)
        rows.extend(held)
    if keys.intersection(manifest.evicted_keys_this_month):
        raise IntegrityError("evicted corpus keys cannot remain active")
    return VerifiedCorpus(
        manifest,
        hashlib.sha256(manifest_bytes).hexdigest(),
        tuple(rows),
        sum(part.bytes for part in manifest.parts),
    )
