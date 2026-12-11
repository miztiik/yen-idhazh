"""How does the configured model produce both readings of one article pair?"""

from __future__ import annotations

from dataclasses import dataclass
from functools import partial
from urllib.parse import urlsplit, urlunsplit

from idhazh import config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.llm.server import (
    TurnMarkers,
    post,
    request_timeout_seconds,
    resolve_endpoint,
)
from idhazh.similarity import bounded_thinking, judge


@dataclass(frozen=True, slots=True)
class ModelReader:
    """The model boundary, with the same judge logic for production and replay."""

    client: judge.Client
    markers: TurnMarkers

    @classmethod
    def from_settings(
        cls, settings: config.Settings, *, base_url: str | None = None
    ) -> ModelReader:
        endpoint = resolve_endpoint(settings.app.model_server.base_url)
        if base_url is not None:
            parts = urlsplit(base_url)
            root = urlunsplit((parts.scheme, parts.netloc, "", "", ""))
            endpoint = resolve_endpoint(root)
            if base_url.rstrip("/") not in (root, endpoint):
                raise ValueError("the judge endpoint must name its server or chat route")
        decode = judge.decode_of(settings)
        entry = decode.entry
        override_minutes = judge_settings.load(settings.config_dir).request_timeout_minutes
        preset_timeout = request_timeout_seconds(entry)
        markers = bounded_thinking.chat_markers(entry)
        client = partial(
            post,
            endpoint=endpoint,
            timeout=preset_timeout if override_minutes is None else override_minutes * 60,
            parse_reply=bounded_thinking.transport_reply,
        )
        return cls(client, markers)

    def read_pair(
        self, left_summary: str, right_summary: str, *, settings: config.Settings
    ) -> judge.Judged:
        return judge.judge_pair(
            left_summary,
            right_summary,
            client=self.client,
            markers=self.markers,
            settings=settings,
        )
