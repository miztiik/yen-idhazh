"""Which retrieval pilot can be measured without hiding missing labels, vectors or qrels?"""

from __future__ import annotations

import math
from collections.abc import Mapping

from idhazh.contracts.story_annotation import AnnotationRecord
from idhazh.contracts.story_candidate_evaluation import CandidateEvaluationSnapshot
from idhazh.contracts.story_candidates import PairFrame, PairRecord, VectorManifest
from idhazh.contracts.story_evaluation import (
    DevelopmentConfig,
    EvaluationReport,
    Partition,
    RetrievalRun,
)
from idhazh.contracts.story_source import SourceFreeze
from idhazh.contracts.story_vector_derivation import DerivedVectorSnapshot
from idhazh.story_dataset.catalog import read_catalog
from idhazh.story_dataset.catalog_context import CatalogContext
from idhazh.story_dataset.sampling import pair_id
from idhazh.story_dataset.storage import Store, digest
from idhazh.story_dataset.vectors import covered_ids, validate_vectors
from idhazh.story_dataset.workers import latest_annotations

LIMITATIONS = [
    "Model labels are not human labels; review agreement is not accuracy.",
    "No maintainer-approved random-audit rate, quality acceptance bound or minimum model "
    "difference.",
    "Representative and challenge pair streams are reported separately, even when IDs overlap.",
    "Recall/NDCG cover only the completely judged candidate universe, not archive retrieval.",
    "This report cannot qualify adoption, fine-tuning or full-archive completion.",
]


def neighbor_metrics(ranking: list[str], relevance: Mapping[str, bool], k: int) -> dict[str, float]:
    if set(ranking) - relevance.keys():
        raise ValueError("unjudged neighbors cannot be treated as negatives")
    if len(set(ranking)) != len(ranking) or len(ranking) < k:
        raise ValueError("ranking needs k distinct neighbors")
    positives = sum(relevance.values())
    if positives == 0 or positives == len(relevance):
        raise ValueError("qrels require both relevant and nonrelevant candidate articles")
    hits = [int(relevance[identity]) for identity in ranking[:k]]
    dcg = sum(hit / math.log2(index + 2) for index, hit in enumerate(hits))
    ideal = sum(1 / math.log2(index + 2) for index in range(min(k, positives)))
    return {
        "precision_at_k": sum(hits) / k,
        "recall_at_k": sum(hits) / positives,
        "ndcg_at_k": dcg / ideal,
    }


def evaluate(
    store: Store,
    manifest: SourceFreeze,
    partition: Partition | None,
    vectors: VectorManifest | None,
    frame: PairFrame | None,
    retrieval: RetrievalRun | None = None,
) -> EvaluationReport:
    blockers = []
    metrics: dict[str, float] = {}
    records = latest_annotations(store)
    catalog = read_catalog(store)
    context = CatalogContext(catalog)
    pair_records = {row.pair_id: row for row in store.records("pair", PairRecord)}
    representative = challenge = 0
    if frame:
        for row in frame.pairs:
            if row.id in pair_records:
                representative += row.representative_probability is not None
                challenge += bool(row.challenge_tags)
    if partition is None:
        blockers.append("no outcome-blind event/article partition has been fixed")
    elif (
        partition.source_sha256 != manifest.source_sha256
        or partition.catalog_revision != catalog.revision
        or partition.annotation_state_sha256
        != digest({key: row.record_id for key, row in sorted(records.items())})
    ):
        blockers.append(
            "partition source/catalog/annotation snapshot changed; rebuild with quarantine"
        )
    if vectors is None:
        blockers.append("no validated vector manifest")
    else:
        validate_vectors(vectors, store.root)
        if vectors.source_sha256 != manifest.source_sha256:
            blockers.append("vectors belong to another source")
    if retrieval is None:
        blockers.append("no declared retrieval rankings")
    evaluated_queries = evaluated_articles = 0
    if retrieval is not None and partition is not None and vectors is not None:
        run = retrieval
        try:
            config = store.get(
                "development-config", run.development_config_sha256, DevelopmentConfig
            )
            if config.partition_sha256 != digest(partition):
                raise ValueError("development config belongs to a different partition")
            if isinstance(vectors, (DerivedVectorSnapshot, CandidateEvaluationSnapshot)):
                selected = config.parameters.get("vector_candidates")
                candidate_slug = (
                    vectors.derivation.slug
                    if isinstance(vectors, DerivedVectorSnapshot)
                    else vectors.candidate.slug
                )
                if (
                    not isinstance(selected, dict)
                    or selected.get(run.model) != digest(vectors)
                    or run.model != candidate_slug
                ):
                    raise ValueError("vector candidate was not frozen in development")
            opened = store.setting("confirmation-opened")
            if run.partition == "confirmation" and opened not in (None, digest(config)):
                raise ValueError(
                    "confirmation was already opened with different development settings"
                )
        except ValueError as error:
            blockers.append(str(error))
        else:
            if (
                run.source_sha256 != manifest.source_sha256
                or run.partition_sha256 != digest(partition)
                or run.vector_manifest_sha256 != digest(vectors)
            ):
                blockers.append("prediction provenance differs from fixed evaluation inputs")
            else:
                ids = set(run.candidate_article_ids) | set(run.rankings)
                usable = covered_ids(vectors, run.model)
                if not ids <= usable:
                    blockers.append(
                        f"{len(ids - usable)} prediction articles lack text-matched vectors"
                    )
                elif any(
                    partition.article_partitions.get(identity) != run.partition for identity in ids
                ):
                    blockers.append(
                        "prediction includes cross-partition, regression or quarantined articles"
                    )
                else:
                    if run.partition == "confirmation":
                        with store.transaction():
                            store.set_setting("confirmation-opened", run.development_config_sha256)
                    if any(
                        identity not in records
                        or records[identity].decision.state != "annotated"
                        or context.resolved_paths(records[identity]) is None
                        for identity in ids
                    ):
                        blockers.append(
                            "prediction universe has incomplete or catalog-pending article "
                            "annotations"
                        )
                    else:
                        conflicts = [
                            review.article_id
                            for review in store.records("review", AnnotationRecord)
                            if (primary := records.get(review.article_id)) is not None
                            and primary.record_id == review.review_target
                            and review.article_id in ids
                            and (
                                context.resolved_paths(primary) != context.resolved_paths(review)
                                or primary.decision.state != review.decision.state
                                or review.decision.state == "unresolved"
                            )
                        ]
                        if conflicts:
                            blockers.append(
                                "independent article-review conflicts remain uncorrected"
                            )
                        elif run.model not in {cache.slug for cache in vectors.caches}:
                            blockers.append(
                                "retrieval model is absent from the validated vector manifest"
                            )
                        elif len(set(run.candidate_article_ids)) != len(run.candidate_article_ids):
                            blockers.append("duplicate candidate-universe IDs")
                        else:
                            results = []
                            for query, ranking in run.rankings.items():
                                if query not in run.candidate_article_ids:
                                    blockers.append(
                                        "query lies outside the declared article universe"
                                    )
                                    continue
                                relevance = {}
                                complete = True
                                for other in run.candidate_article_ids:
                                    if query == other:
                                        continue
                                    judgment = pair_records.get(pair_id(query, other))
                                    if judgment is None:
                                        complete = False
                                        break
                                    reviews = [
                                        r
                                        for r in store.records("pair-review", PairRecord)
                                        if r.review_target == judgment.record_id
                                    ]
                                    field_name = (
                                        "coverage"
                                        if run.relation == "duplicate"
                                        else run.relation
                                    )
                                    if any(
                                        getattr(r.decision, field_name)
                                        != getattr(judgment.decision, field_name)
                                        for r in reviews
                                    ):
                                        complete = False
                                        blockers.append(
                                            "independent pair-review conflicts remain uncorrected"
                                        )
                                        break
                                    value = getattr(judgment.decision, field_name)
                                    if value == "unresolved":
                                        complete = False
                                        break
                                    relevance[other] = value in ("shared", "same", "duplicate")
                                    if run.relation == "occurrence" and value == "partial":
                                        # Partial occurrence overlap is relevant here, not at
                                        # duplicate level.
                                        relevance[other] = True
                                if not complete:
                                    blockers.append(
                                        "incomplete qrels; unjudged/unresolved candidates are not "
                                        "negatives"
                                    )
                                    continue
                                try:
                                    results.append(neighbor_metrics(ranking, relevance, run.k))
                                except ValueError as error:
                                    blockers.append(str(error))
                            if len(results) == len(run.rankings) and results:
                                metrics.update(
                                    {
                                        f"{run.relation}:{name}": sum(
                                            row[name] for row in results
                                        )
                                        / len(results)
                                        for name in results[0]
                                    }
                                )
                                evaluated_queries = len(results)
                                evaluated_articles = len(run.candidate_article_ids)
    if blockers:
        metrics = {}
        evaluated_queries = evaluated_articles = 0
    return EvaluationReport(
        source_sha256=manifest.source_sha256,
        state="blocked" if blockers else "pilot-measured",
        scope="declared-candidate-article-universe-not-full-archive",
        blockers=sorted(set(blockers)),
        metrics=metrics,
        evaluated_queries=evaluated_queries,
        evaluated_articles=evaluated_articles,
        representative_pairs_judged=representative,
        challenge_pairs_judged=challenge,
        limitations=LIMITATIONS,
    )
