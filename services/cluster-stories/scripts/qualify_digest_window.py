"""Check one fixed digest window through the pinned services without writing a digest."""

import argparse
import json
import os
import resource
import time
from collections import Counter
from datetime import UTC, date, datetime
from datetime import time as utc_time
from itertools import combinations
from pathlib import Path

from idhazh import assemble
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice, ResolveClusterIdsRequest
from idhazh.similarity.group_story_window import cross_source_pairs
from idhazh.stages.assemble import _earlier_days
from text_encoder.declare_contracts import HEALTH_PATH as ENCODER_HEALTH
from text_encoder.declare_contracts import EncodeTextsRequest, Vector
from text_encoder.declare_contracts import Health as EncoderHealth
from text_encoder.declare_contracts import Skip as TextSkip
from text_encoder.own_encoder import EncoderClient, own_encoder

from cluster_stories.cluster_window import split_window
from cluster_stories.declare_contracts import (
    HEALTH_PATH,
    ArticleWindow,
    ClusterStoriesRequest,
    Health,
)
from cluster_stories.group_assembled_digest import DigestClusterService, article_window
from cluster_stories.load_settings import resolve_config
from cluster_stories.own_services import own_cluster
from cluster_stories.prepare_recipe_assets import SETTINGS
from cluster_stories.represent_articles import represent_articles

DATE = date(2026, 12, 5)
SAME_EVENT = frozenset(("ai-q4je1gkpbtafstnc", "business-economy-yk3hx6t8k18dtm41"))
LOOKALIKE = "business-economy-2c4cdz61v58h1nyh"
FORMER_CAP = 2048


def peak_rss_kib(pid: int) -> int:
    for line in (Path("/proc") / str(pid) / "status").read_text().splitlines():
        if line.startswith("VmHWM:"):
            return int(line.split()[1])
    raise RuntimeError("Linux could not report the owned process's peak RSS")


def qualify_context(encoder: EncoderClient) -> tuple[dict[str, object], bool]:
    cap = encoder.expected.max_tokens
    begin = time.monotonic()
    try:
        result = encoder.encode(EncodeTextsRequest(texts=(
            # Reserve room for the pinned task prefix and special tokens.
            " the" * (cap - 32),
            " the" * (cap + 1),
        )))
    except TimeoutError:
        return {"limit_ms": encoder.settings.request_timeout_ms, "timeout": True}, False
    accepted, overflow = result.results
    passed = (
        isinstance(accepted, Vector) and FORMER_CAP < accepted.tokens_in <= cap
        and isinstance(overflow, TextSkip) and overflow.code == "TOKEN_LIMIT"
        and overflow.tokens_in > cap and result.work.forwards == 1
    )
    return {
        "old_cap": FORMER_CAP, "cap": cap, "whole_input_tokens": accepted.tokens_in,
        "overflow_tokens": overflow.tokens_in,
        "overflow_status": overflow.code if isinstance(overflow, TextSkip) else overflow.status,
        "forwards": result.work.forwards, "ms": round((time.monotonic() - begin) * 1000),
        "limit_ms": encoder.settings.request_timeout_ms,
    }, passed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    start = time.monotonic()
    root = Path.cwd()
    service = DigestClusterService(root, resolve_config(root, SETTINGS), args.assets)
    recipe, settings = service.recipe, service.settings
    cutoff = datetime.combine(DATE, utc_time.max, tzinfo=UTC)
    day_root = assemble.day_dir(root / "frontend/public/digest", DATE.isoformat())
    day = DigestDay.read(day_root / "digest.json")
    earlier = _earlier_days(DATE.isoformat(), window_hours=recipe.window_hours, cutoff=cutoff)
    window = article_window(DATE, cutoff, day.items, earlier)
    cases = SAME_EVENT | {LOOKALIKE}
    case_window = ArticleWindow(
        date=DATE, cutoff=cutoff,
        articles=tuple(one for one in window.articles if one.article.item_id in cases),
    )
    if {one.article.item_id for one in case_window.articles} != cases:
        raise ValueError("The named qualification cases are incomplete")
    request = ClusterStoriesRequest(
        date=window.date, cutoff=cutoff, articles=window.articles,
        uuid=ResolveClusterIdsRequest(
            accepted_base="qualification", source_delivery=DATE.isoformat(), cutoff=cutoff,
            admitted_fresh_keys=(), accepted=AcceptedActiveSlice(cutoff=cutoff, clusters=()),
        ),
    )
    start_encoder = time.monotonic()
    with own_encoder(
        resolve_config(root, settings.encoder_settings_file),
        resolve_config(root, recipe.encoder_preset_file),
        args.assets,
    ) as encoder:
        encoder_ready = time.monotonic()
        encoder_pid = EncoderHealth.model_validate_json(encoder.read(ENCODER_HEALTH)).pid
        start_cluster = time.monotonic()
        with own_cluster(root, service.settings_file, encoder) as cluster:
            cluster_ready = time.monotonic()
            cluster_pid = Health.model_validate_json(cluster.read(HEALTH_PATH)).pid
            start_request = time.monotonic()
            result = cluster.cluster(request)
            end_request = time.monotonic()
            # One window decides membership. Separately read only the three
            # known cases' vector terms so a failure identifies the blocking rule.
            represented = represent_articles(
                case_window, recipe, settings, encoder,
                deadline=end_request + settings.request_timeout_ms / 1000,
            )
            today, before = split_window(case_window, represented)
            scored = {
                frozenset((row.left, row.right)): row
                for row in cross_source_pairs(
                    today, None, same_story=recipe.policy,
                    group_identical_titles=recipe.group_identical_titles,
                    window_hours=recipe.window_hours, earlier=before,
                    full_vectors=represented.full_vectors,
                )
            }
            pair_report = []
            for one, other in combinations(sorted(cases), 2):
                pair = scored.get(frozenset((one, other)))
                left = represented.title_vectors.get(one)
                right = represented.title_vectors.get(other)
                pair_report.append({
                    "case": [one, other],
                    "score": pair.score if pair is not None else None,
                    "full_cosine": pair.cosine if pair is not None else None,
                    "reduced_headline": pair.headline if pair is not None else None,
                    "title_cosine": sum(x * y for x, y in zip(left, right, strict=True))
                    if left is not None and right is not None else None,
                })
            cluster_peak = peak_rss_kib(cluster_pid)
            stop_cluster = time.monotonic()
        cluster_stopped = time.monotonic()
        context, context_passed = qualify_context(encoder)
        memory_ceiling = (
            resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            + peak_rss_kib(encoder_pid) + cluster_peak
        )
        stop_encoder = time.monotonic()
    encoder_stopped = time.monotonic()
    same_event = next(
        (group for group in result.clusters if set(group.full_member_item_ids) >= SAME_EVENT),
        None,
    )
    skipped_cases = [str(skip.code) for skip in result.skips if skip.item_id in cases]
    joined = same_event is not None
    kept_apart = not any(
        LOOKALIKE in group.full_member_item_ids
        and SAME_EVENT.intersection(group.full_member_item_ids)
        for group in result.clusters
    )
    timings = {
        "encoder_startup": (encoder_ready - start_encoder, encoder.settings.startup_timeout_ms),
        "cluster_startup": (cluster_ready - start_cluster, settings.startup_timeout_ms),
        "cluster_request": (end_request - start_request, settings.request_timeout_ms),
        "cluster_shutdown": (cluster_stopped - stop_cluster, settings.host.shutdown_timeout_ms),
        "encoder_shutdown": (
            encoder_stopped - stop_encoder, encoder.settings.host.shutdown_timeout_ms
        ),
    }
    host_kib = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") // 1024
    print(json.dumps({
        "recipe": result.recipe.model_dump(mode="json"),
        "days": sorted({one.day.isoformat() for one in window.articles}),
        "articles": len(window.articles),
        "pair_limit": settings.max_pairs,
        "article_limit": settings.max_articles,
        "skips": dict(Counter(f"{one.role}:{one.code}" for one in result.skips)),
        "case_skips": skipped_cases,
        "joined_same_event": joined,
        "kept_lookalike_apart": kept_apart,
        "case_pairs": pair_report,
        "whole_text": context,
        "policy": recipe.policy.model_dump(),
        "timings": {
            step: {"ms": round(elapsed * 1000), "limit_ms": limit}
            for step, (elapsed, limit) in timings.items()
        },
        "script_wall_ms": round((encoder_stopped - start) * 1000),
        "peak_rss_upper_bound_kib": memory_ceiling,
        "runner_memory_kib": host_kib,
        "runner_vcpu": len(os.sched_getaffinity(0)),
    }, indent=2))
    return int(
        not joined or not kept_apart or bool(skipped_cases) or not context_passed
        or memory_ceiling > host_kib
        or any(elapsed * 1000 > limit for elapsed, limit in timings.values())
    )


if __name__ == "__main__":
    raise SystemExit(main())
