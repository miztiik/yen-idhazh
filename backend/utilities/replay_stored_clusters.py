"""How does the frozen stored-vector baseline expose membership before display caps?"""

import hashlib
import tempfile
import time
from datetime import date
from pathlib import Path

from cluster_stories.declare_contracts import ClusterStoriesRequest
from cluster_stories.load_settings import load_recipe, load_settings
from local_api_host.propagate_trace_context import create_root_operation
from text_encoder.declare_contracts import EncodeTextsRequest, Vector
from text_encoder.own_encoder import own_encoder

from idhazh.atomic_write import write_atomic
from idhazh.contracts.digest_day import DigestDay, DigestEmbeddings, DigestItem
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.story_cluster_replay import (
    ArmReading,
    BlindedPacket,
    HumanLabels,
    ReplaySettings,
)
from idhazh.similarity.group_story_window import EarlierDay, group_same_story, vector_bytes
from utilities.load_cluster_replay import replay_id
from utilities.run_cluster_replay import window_roster
from utilities.score_cluster_replay import score_memberships


def stored_block(digest: DigestDay) -> tuple[list[DigestItem], DigestEmbeddings | None]:
    items = [
        item.model_copy(update={"item_id": replay_id(digest.date, item.item_id, item.vertical)})
        for item in digest.items
    ]
    if digest.embeddings is None:
        return items, None
    original = {one.item_id: one for one in digest.items}
    vectors = {
        replay_id(digest.date, key, original[key].vertical): value
        for key, value in digest.embeddings.vectors.items() if key in original
    }
    return items, digest.embeddings.model_copy(update={"vectors": vectors})


def run_stored_baseline(
    root: Path, settings: ReplaySettings, days: tuple[DigestDay, ...], packet: BlindedPacket,
    output: Path, writer: WriterIdentity, labels: HumanLabels | None,
    requests: tuple[ClusterStoriesRequest, ...],
) -> None:
    cluster = load_settings(root / settings.cluster_settings_file)
    recipe = load_recipe(root, cluster)
    blocks = {digest.date: stored_block(digest) for digest in days}
    for digest, request in zip(days, requests, strict=True):
        task = f"stored-baseline-{digest.date[-2:]}"
        start = time.monotonic()
        titles: dict[str, tuple[float, ...]] = {}
        skips: list[dict[str, str]] = []
        tokens = calls = 0
        seconds = 0.0
        roster = window_roster(request, recipe.window_hours)
        raw_items, embeddings = blocks[digest.date]
        items = [one for one in raw_items if one.item_id in roster]
        before = tuple(
            EarlierDay(
                date=day, items=[one for one in articles if one.item_id in roster],
                embeddings=vectors,
            )
            for day, (articles, vectors) in blocks.items() if day < digest.date
        )
        all_items = items + [one for previous in before for one in previous.items]
        if recipe.policy.use_title_vectors:
            with tempfile.TemporaryFile() as log, own_encoder(
                root / cluster.encoder_settings_file, root / settings.encoder_presets[0],
                root / settings.control_assets, stderr=log.fileno(),
            ) as encoder:
                encoder.operation = create_root_operation()
                for offset in range(0, len(all_items), encoder.settings.max_texts):
                    batch = all_items[offset:offset + encoder.settings.max_texts]
                    reply = encoder.encode(
                        EncodeTextsRequest(texts=tuple(one.title for one in batch))
                    )
                    tokens += reply.work.tokens_in
                    calls += reply.work.forwards
                    seconds += reply.work.model_seconds
                    for item, encoded in zip(batch, reply.results, strict=True):
                        if isinstance(encoded, Vector):
                            titles[item.item_id] = encoded.vector
                        else:
                            skips.append({
                                "item_id": item.item_id, "role": "title", "code": encoded.code,
                            })
        _, clusters = group_same_story(
            items, embeddings, same_story=recipe.policy,
            group_identical_titles=recipe.group_identical_titles,
            window_hours=recipe.window_hours, earlier=before,
            title_vectors=titles, emit_diagnostics=False,
        )
        groups = tuple(one.full_member_item_ids for one in clusters)
        stored_ids = set()
        for day, (articles, vectors) in blocks.items():
            if day > digest.date:
                continue
            for item in articles:
                if item.item_id not in roster:
                    continue
                if (
                    vectors is not None and item.item_id in vectors.vectors
                    and any(character.isalnum() for character in item.summary)
                    and vector_bytes(vectors.vectors[item.item_id], vectors.dimensions) is not None
                ):
                    stored_ids.add(item.item_id)
                else:
                    skips.append({
                        "item_id": item.item_id, "role": "full", "code": "MISSING_STORED_VECTOR",
                    })
        reading = ArmReading(
            run_id=writer.run_id, attempt=writer.attempt, revision=writer.git_sha,
            source_commit=settings.source_commit, roster_sha256=packet.roster_sha256,
            task_name=task, day=date.fromisoformat(digest.date),
            encoder_preset=settings.encoder_presets[0],
            recipe_sha256=hashlib.sha256(recipe.model_dump_json().encode()).hexdigest(),
            phase="stored-baseline", repetition=0, input_arm="stored-baseline",
            roster_size=len(roster),
            completed_articles=len(stored_ids - {one["item_id"] for one in skips}),
            member_groups=groups, skips=tuple(skips),
            tokens_in=tokens, model_calls=calls, model_seconds=seconds,
            wall_ms=(time.monotonic() - start) * 1000, startup_ms=None,
            task_receipts=(),
            missing_evidence=("stored-vector-inference-cost-unavailable",)
            + (("independent-blinded-human-labels",) if labels is None else ()),
            pair_readings=score_memberships(packet, labels, roster, groups, digest.date),
        )
        write_atomic(output / f"{task}.json", reading.model_dump_json(indent=2))
