"""Prepare a job-local faithfulness graph verified against the model publisher's weights."""

import argparse
import hashlib
from pathlib import Path

from idhazh.atomic_write import write_atomic
from idhazh.config import REPO_ROOT
from idhazh.contracts.faithfulness_artifacts import (
    FaithfulnessAssetSettings,
    VerifiedFaithfulnessAssets,
)

_SETTINGS = Path("config/summary-evals/faithfulness-scorer.json")
_ASSET_DIRECTORY = Path("backend/var/faithfulness-scorer")
_MANIFEST = "verified-assets.json"


def _download(
    repo: str, filename: str, cache: Path, limit: int, timeout: int,
) -> tuple[Path, str, str]:
    from huggingface_hub import get_hf_file_metadata, hf_hub_download, hf_hub_url

    metadata = get_hf_file_metadata(hf_hub_url(repo, filename), token=False, timeout=timeout)
    if not metadata.commit_hash or not metadata.size or metadata.size > limit:
        raise ValueError("Missing or out-of-bounds faithfulness artifact metadata")
    downloaded = hf_hub_download(
        repo, filename, revision=metadata.commit_hash, cache_dir=cache, token=False,
        etag_timeout=timeout,
    )
    if not isinstance(downloaded, str):
        raise ValueError("Expected a downloaded faithfulness artifact")
    path = Path(downloaded).resolve(strict=True)
    if not path.is_relative_to(cache) or path.stat().st_size != metadata.size:
        raise ValueError("Downloaded faithfulness artifact does not match its metadata")
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if metadata.etag and len(metadata.etag) == len(digest) and metadata.etag != digest:
        raise ValueError("Downloaded faithfulness artifact checksum did not match")
    return path, metadata.commit_hash, digest


def prepare_faithfulness_assets(root: Path) -> Path:
    from utilities.verify_faithfulness_weights import verify_faithfulness_weights

    root = root.resolve()
    settings = FaithfulnessAssetSettings.model_validate_json((root / _SETTINGS).read_bytes())
    directory = (root / _ASSET_DIRECTORY).resolve()
    cache = directory / "hub"
    timeout = settings.metadata_timeout_seconds
    graph, _, graph_hash = _download(
        settings.conversion, "model.onnx", cache, settings.max_artifact_bytes, timeout,
    )
    weights, revision, weights_hash = _download(
        settings.checkpoint, "model.safetensors", cache, settings.max_artifact_bytes, timeout,
    )
    verify_faithfulness_weights(graph, weights)
    tokenizer, _, tokenizer_hash = _download(
        settings.foundation, "tokenizer.json", cache, settings.max_tokenizer_bytes, timeout,
    )
    manifest = VerifiedFaithfulnessAssets(
        graph=graph.relative_to(root).as_posix(),
        tokenizer=tokenizer.relative_to(root).as_posix(),
        revision=revision,
        weights_sha256=weights_hash,
        graph_sha256=graph_hash,
        tokenizer_sha256=tokenizer_hash,
        execution=settings.execution,
    )
    destination = directory / _MANIFEST
    write_atomic(destination, manifest.model_dump_json())
    return destination.relative_to(root)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    print(prepare_faithfulness_assets(REPO_ROOT).as_posix())


if __name__ == "__main__":
    main()
