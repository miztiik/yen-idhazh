"""Read one local article snapshot using the harvester's committed byte bounds."""

from __future__ import annotations

from pathlib import Path

from utilities.publication_request import IntegrityError
from utilities.read_article_corpus import CorpusReadLimits, VerifiedCorpus, read_snapshot

CONFIG = Path(__file__).resolve().parents[2] / "config" / "corpus-harvester" / "harvest-corpus.json"


def read_local_snapshot(manifest: Path, *, config_path: Path = CONFIG) -> VerifiedCorpus:
    limits = CorpusReadLimits.model_validate_json(config_path.read_bytes())
    def read(path: str, limit: int) -> bytes:
        local = manifest.parent / Path(path).relative_to("corpus")
        with local.open("rb") as source:
            data = source.read(limit + 1)
        if len(data) > limit:
            raise IntegrityError("corpus file exceeds its declared byte bound")
        return data

    with manifest.open("rb") as source:
        manifest_bytes = source.read(limits.max_snapshot_bytes + 1)
    return read_snapshot(manifest_bytes, read, limits)
