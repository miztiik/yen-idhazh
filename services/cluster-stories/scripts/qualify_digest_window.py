"""Check the fixed digest window through one private publication retry."""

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
from idhazh.similarity.group_story_window import _day_scoring, _pair_terms
from idhazh.stages.assemble import _earlier_days
from qualify_publication_retry import qualify_retry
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
    ClusterStoriesResult,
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


def case_scores(
    request: ClusterStoriesRequest, service: DigestClusterService, encoder: EncoderClient,
    deadline: float | None,
) -> list[dict[str, object]]:
    """Read the fixed pairs with Assembly's scorer, including the same-outlet pair."""
    cases = SAME_EVENT | {LOOKALIKE}
    case_window = ArticleWindow(
        date=request.date, cutoff=request.cutoff,
        articles=tuple(one for one in request.articles if one.article.item_id in cases),
    )
    if {one.article.item_id for one in case_window.articles} != cases:
        raise ValueError("The named qualification cases are incomplete")
    recipe = service.recipe
    represented = represent_articles(
        case_window, recipe, service.settings, encoder, deadline=deadline,
    )
    today, before = split_window(case_window, represented)
    scoring = _day_scoring(
        today, None, same_story=recipe.policy, group_identical_titles=recipe.group_identical_titles,
        window_hours=recipe.window_hours, earlier=before, full_vectors=represented.full_vectors,
    )
    pair_report: list[dict[str, object]] = []
    for one, other in combinations(sorted(cases), 2):
        pair = (
            _pair_terms(one, other, scoring)
            if scoring is not None and one in scoring.vectors and other in scoring.vectors
            else None
        )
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
    return pair_report


class MeasuredClusterService(DigestClusterService):
    """Observe the same bounded Assembly request and its owned processes."""

    def __init__(self, root: Path, settings: Path, assets: Path) -> None:
        super().__init__(root, settings, assets)
        self.window: ArticleWindow | None = None
        self.readings: dict[str, object] = {}
        self.qualified = False

    def _exchange(
        self, request: ClusterStoriesRequest, deadline: float | None,
    ) -> ClusterStoriesResult:
        if self.window is None or self.readings:
            raise ValueError("The qualification must rebuild exactly one named window")
        if deadline is None:
            raise ValueError("The qualification must run inside the publication deadline")
        if (
            request.cutoff != self.window.cutoff
            or {one.article.item_id: one for one in request.articles}
            != {one.article.item_id: one for one in self.window.articles}
        ):
            raise ValueError("Private rebuild did not present the full fixed article window")
        settings, recipe = self.settings, self.recipe
        start_encoder = time.monotonic()
        with own_encoder(
            resolve_config(self.root, settings.encoder_settings_file),
            resolve_config(self.root, recipe.encoder_preset_file),
            self.assets, deadline=deadline,
        ) as encoder:
            encoder_ready = time.monotonic()
            encoder_pid = EncoderHealth.model_validate_json(encoder.read(ENCODER_HEALTH)).pid
            start_cluster = time.monotonic()
            with own_cluster(self.root, self.settings_file, encoder, deadline=deadline) as cluster:
                cluster_ready = time.monotonic()
                cluster_pid = Health.model_validate_json(cluster.read(HEALTH_PATH)).pid
                start_request = time.monotonic()
                result = self._query(cluster, request, deadline)
                end_request = time.monotonic()
                pair_report = case_scores(request, self, encoder, deadline)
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
        groups = [set(group.full_member_item_ids) for group in result.clusters]
        cases = SAME_EVENT | {LOOKALIKE}
        skipped_cases = [skip.code for skip in result.skips if skip.item_id in cases]
        joined = any(group >= SAME_EVENT for group in groups)
        kept_apart = not any(LOOKALIKE in group and SAME_EVENT & group for group in groups)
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
        self.readings = {
            "recipe": result.recipe.model_dump(mode="json"),
            "days": sorted({one.day.isoformat() for one in request.articles}),
            "articles": len(request.articles),
            "pair_limit": settings.max_pairs,
            "article_limit": settings.max_articles,
            "skips": dict(Counter(f"{one.role}:{one.code}" for one in result.skips)),
            "case_skips": skipped_cases,
            "joined_same_event": joined,
            "kept_lookalike_apart": kept_apart,
            "case_group_sizes": sorted(len(group) for group in groups if group & cases),
            "case_pairs": pair_report,
            "whole_text": context,
            "policy": recipe.policy.model_dump(),
            "timings": {
                step: {"ms": round(elapsed * 1000), "limit_ms": limit}
                for step, (elapsed, limit) in timings.items()
            },
            "peak_rss_upper_bound_kib": memory_ceiling,
            "runner_memory_kib": host_kib,
            "runner_vcpu": len(os.sched_getaffinity(0)),
        }
        self.qualified = (
            joined and kept_apart and not skipped_cases and context_passed
            and memory_ceiling <= host_kib
            and all(elapsed * 1000 <= limit for elapsed, limit in timings.values())
        )
        return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    start = time.monotonic()
    root = Path.cwd()
    service = MeasuredClusterService(root, resolve_config(root, SETTINGS), args.assets)
    cutoff = datetime.combine(DATE, utc_time.max, tzinfo=UTC)
    day_root = assemble.day_dir(root / "frontend/public/digest", DATE.isoformat())
    day = DigestDay.read(day_root / "digest.json")
    earlier = _earlier_days(DATE.isoformat(), window_hours=service.window_hours, cutoff=cutoff)
    service.window = article_window(DATE, cutoff, day.items, earlier)
    retry = qualify_retry(root, day, [one.date for one in earlier], service)
    print(
        json.dumps({
            **service.readings, "publication_retry": retry,
            "script_wall_ms": round((time.monotonic() - start) * 1000),
        }, indent=2),
        flush=True,
    )
    return int(not service.qualified or not retry["private_push_verified"])


if __name__ == "__main__":
    raise SystemExit(main())
