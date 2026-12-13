"""How do frozen development settings rank candidate neighbors without reading gold labels?"""

from __future__ import annotations

from typing import Literal

import numpy as np

from idhazh.contracts.story_candidate_evaluation import CandidateEvaluationSnapshot
from idhazh.contracts.story_candidates import VectorManifest
from idhazh.contracts.story_evaluation import DevelopmentConfig, Partition, RetrievalRun
from idhazh.contracts.story_vector_derivation import DerivedVectorSnapshot
from idhazh.story_dataset.storage import Store, digest
from idhazh.story_dataset.vectors import covered_ids, model_matrix, validate_vectors


def freeze_development(store: Store, config: DevelopmentConfig, partition: Partition) -> None:
    if (
        config.partition_sha256 != digest(partition)
        or config.source_sha256 != partition.source_sha256
    ):
        raise ValueError("development settings belong to another fixed partition")
    if not {"development", "confirmation"} <= set(partition.article_partitions.values()):
        raise ValueError("need fresh qualified development and confirmation event groups")
    with store.transaction():
        if store.setting("confirmation-opened"):
            raise ValueError(
                "confirmation was already opened; cannot retrofit development settings"
            )
        store.save("development-config", digest(config), config)


def predict(
    store: Store,
    partition: Partition,
    vectors: VectorManifest,
    config: DevelopmentConfig,
    universe: list[str],
    model: str,
    selected_partition: Literal["development", "confirmation"],
    relation: Literal["topic", "event", "story", "occurrence", "duplicate"],
    k: int,
    block_size: int = 32,
) -> RetrievalRun:
    saved_config = store.get("development-config", digest(config), DevelopmentConfig)
    if saved_config != config or config.partition_sha256 != digest(partition):
        raise ValueError("prediction configuration was not frozen against this partition")
    validate_vectors(vectors, store.root)
    if isinstance(vectors, (DerivedVectorSnapshot, CandidateEvaluationSnapshot)):
        selection = config.parameters.get("vector_candidates")
        candidate_slug = (
            vectors.derivation.slug
            if isinstance(vectors, DerivedVectorSnapshot)
            else vectors.candidate.slug
        )
        if (
            not isinstance(selection, dict)
            or selection.get(model) != digest(vectors)
            or candidate_slug != model
            or vectors.source_sha256 != partition.source_sha256
        ):
            raise ValueError(
                "vector candidate must be selected in development before confirmation"
            )
    opened = store.setting("confirmation-opened")
    if selected_partition == "confirmation" and opened not in (None, digest(config)):
        raise ValueError("confirmation was already opened with different development settings")
    if len(universe) < 2 or len(set(universe)) != len(universe) or k >= len(universe):
        raise ValueError("need distinct candidate articles and k < universe size")
    if any(partition.article_partitions.get(i) != selected_partition for i in universe):
        raise ValueError("candidate universe crosses held-out partitions or quarantine")
    model_ids, matrix = model_matrix(vectors, model, store.root)
    usable = covered_ids(vectors, model)
    valid = {identity: i for i, identity in enumerate(model_ids) if identity in usable}
    if not set(universe) <= valid.keys():
        raise ValueError("prediction universe lacks text-matched vectors")
    cache = next((cache for cache in vectors.caches if cache.slug == model), None)
    if cache is None:
        raise ValueError("unknown saved encoder")
    selected = np.asarray(matrix[[valid[i] for i in universe]], dtype=np.float64)
    selected /= np.linalg.norm(selected, axis=1, keepdims=True)
    rankings: dict[str, list[str]] = {}
    for start in range(0, len(universe), block_size):
        scores = selected[start : start + block_size] @ selected.T
        for offset in range(len(scores)):
            index = start + offset
            scores[offset, index] = -np.inf
            rankings[universe[index]] = [
                universe[int(i)] for i in np.argsort(-scores[offset], kind="stable")[:k]
            ]
    if selected_partition == "confirmation":
        with store.transaction():
            store.set_setting("confirmation-opened", digest(config))
    return RetrievalRun.model_validate(
        {
            "source_sha256": vectors.source_sha256,
            "partition_sha256": digest(partition),
            "vector_manifest_sha256": digest(vectors),
            "partition": selected_partition,
            "development_config_sha256": digest(config),
            "model": model,
            "relation": relation,
            "k": k,
            "candidate_article_ids": universe,
            "rankings": rankings,
        }
    )
