"""How are only the named frozen days turned into a blinded replay roster?"""

import hashlib
import random
import subprocess
import tempfile
from datetime import UTC, datetime, time
from pathlib import Path

from cluster_stories.declare_contracts import Article, ClusterStoriesRequest, Placement
from cluster_stories.declare_uuid_contracts import AcceptedActiveSlice, ResolveClusterIdsRequest

from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.story_cluster_replay import BlindedPacket, ReplaySettings, RosterEntry


def read_settings(path: Path) -> ReplaySettings:
    return ReplaySettings.model_validate_json(path.read_bytes())


def read_days(root: Path, settings: ReplaySettings) -> tuple[DigestDay, ...]:
    days: list[DigestDay] = []
    for frozen in settings.days:
        path = f"frontend/public/digest/{frozen.day.strftime('%Y/%m/%d')}/digest.json"
        with tempfile.TemporaryFile() as output:
            subprocess.run(
                ["git", "show", f"{settings.source_commit}:{path}"],
                cwd=root, stdout=output, stderr=subprocess.DEVNULL, check=True,
                timeout=settings.source_timeout_seconds,
            )
            output.seek(0)
            raw = output.read(settings.max_digest_bytes + 1)
        if len(raw) > settings.max_digest_bytes or hashlib.sha256(raw).hexdigest() != frozen.sha256:
            raise ValueError("Frozen digest exceeds its bound or differs from its committed hash")
        digest = DigestDay.model_validate_json(raw)
        if digest.date != frozen.day.isoformat():
            raise ValueError("Frozen digest has a different UTC day")
        days.append(digest)
    return tuple(days)


def replay_id(day: str, item_id: str, vertical: str) -> str:
    # Numeric suffix is a placement identity, not an article-supplied filename.
    suffix = int.from_bytes(hashlib.sha256(f"{day}:{item_id}".encode()).digest()[:10])
    return f"{vertical}-{suffix}"


def build_packet(days: tuple[DigestDay, ...], settings: ReplaySettings) -> BlindedPacket:
    entries = [
        (digest.date, item)
        for digest in days
        for item in digest.items
    ]
    random.Random(settings.blinded_seed).shuffle(entries)
    roster = tuple(
        RosterEntry(
            alias=f"case-{index:06}", day=datetime.fromisoformat(day).date(),
            item_id=item.item_id, replay_item_id=replay_id(day, item.item_id, item.vertical),
            text_sha256=hashlib.sha256(f"{item.title}. {item.summary}".encode()).hexdigest(),
        )
        for index, (day, item) in enumerate(entries)
    )
    digest = hashlib.sha256(
        "\n".join(one.model_dump_json() for one in roster).encode()
    ).hexdigest()
    return BlindedPacket(source_commit=settings.source_commit, roster_sha256=digest, entries=roster)


def build_windows(
    days: tuple[DigestDay, ...], settings: ReplaySettings,
) -> tuple[ClusterStoriesRequest, ...]:
    requests: list[ClusterStoriesRequest] = []
    for digest in days:
        day = datetime.fromisoformat(digest.date).date()
        cutoff = datetime.combine(day, time.max, UTC)
        articles = tuple(
            Placement(
                day=datetime.fromisoformat(previous.date).date(),
                article=Article.model_validate_json(
                    item.model_copy(
                        update={"item_id": replay_id(previous.date, item.item_id, item.vertical)}
                    ).model_dump_json(include=set(Article.model_fields))
                ),
            )
            for previous in days if previous.date <= digest.date
            for item in previous.items
        )
        requests.append(
            ClusterStoriesRequest(
                date=day, cutoff=cutoff, articles=articles,
                uuid=ResolveClusterIdsRequest(
                    accepted_base=settings.source_commit,
                    source_delivery=f"replay-{digest.date}",
                    cutoff=cutoff, admitted_fresh_keys=(),
                    accepted=AcceptedActiveSlice(cutoff=cutoff, clusters=()),
                ),
            )
        )
    return tuple(requests)
