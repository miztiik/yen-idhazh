"""How does the configured model produce both readings of one article pair?"""

from __future__ import annotations

from dataclasses import dataclass
from functools import partial

from idhazh import config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.llm.server import (
    TurnMarkers,
    completion_url,
    derive_turn_markers,
    post,
    request_timeout_seconds,
    resolve_endpoint,
    token_pieces,
    token_positions,
)
from idhazh.similarity import bounded_thinking, judge, prompt


@dataclass(frozen=True, slots=True)
class ModelReader:
    """The model boundary, with the same judge logic for production and replay."""

    client: judge.Client
    markers: TurnMarkers

    @classmethod
    def from_settings(
        cls, settings: config.Settings, *, base_url: str | None = None
    ) -> ModelReader:
        base_url = base_url or resolve_endpoint(settings.app.model_server.base_url)
        decode = judge.decode_of(settings)
        entry = decode.entry
        override_minutes = judge_settings.load(settings.config_dir).request_timeout_minutes
        preset_timeout = request_timeout_seconds(entry)
        prompt.first_token_openings(partial(token_pieces, base_url, timeout=preset_timeout))
        markers = derive_turn_markers(base_url, entry=entry, timeout=preset_timeout)
        if decode.bounded is not None:
            decode.bounded.require_thinking_opening(markers)
            decode.bounded.prove_tokenizer(
                partial(token_positions, base_url, timeout=preset_timeout)
            )
        client = partial(
            post,
            endpoint=completion_url(base_url),
            timeout=preset_timeout if override_minutes is None else override_minutes * 60,
            reasoning_delimiters=entry.reasoning_delimiters,
            parse_reply=bounded_thinking.transport_reply if decode.bounded is not None else None,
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
