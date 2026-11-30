"""In-memory protocol inputs for the selected, bounded similarity judge."""

import json
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from typing import Any

from idhazh import config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.llm.server import TurnMarkers

from .models import a_markers
from .paths import CONFIG_DIR

CLOSE_ID = 248069
FRAME_ID = 271
EOG_ID = 248046
WINDOW = ((" YES", -0.1), ("NO", -2.0))


def bounded_settings(root: Path, *, budget: int = 64) -> config.Settings:
    """Keep the real preset and set the proposed judge-only envelope for this run."""
    settings = judge_settings.load_runtime(CONFIG_DIR)
    target = root / judge_settings.JUDGE_FILE
    target.parent.mkdir(parents=True, exist_ok=True)
    raw = json.loads((CONFIG_DIR / judge_settings.JUDGE_FILE).read_text(encoding="utf-8"))
    raw["bounded_thinking"] = {
        "max_reasoning_tokens": budget,
        "end_token_ids": [CLOSE_ID, FRAME_ID],
    }
    target.write_text(json.dumps(raw), encoding="utf-8")
    evaluation = Path("judges/content-similarity-evaluation.json")
    (root / evaluation).write_bytes((CONFIG_DIR / evaluation).read_bytes())
    file = settings.app.prompt_files.compare_articles
    target = root / file
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes((CONFIG_DIR / file).read_bytes())
    return replace(settings, config_dir=root)


def bounded_markers(settings: config.Settings) -> TurnMarkers:
    entry = settings.models.summarizer
    return a_markers(
        thinking_close=entry.thinking_close, thinking_kwarg=entry.thinking_kwarg,
        reasoning_delimiters=entry.reasoning_delimiters,
    )


def bounded_reply(
    request: Mapping[str, Any], *,
    thought: tuple[str, ...] = ("NO", " </", "think", ">"),
    verdict: tuple[str, ...] = (" ", "Y", "ES"),
    window: tuple[tuple[str, float], ...] = WINDOW,
    sent: int = 47,
) -> dict[str, Any]:
    """Selected output and echo fields as b12359 sends them, not real model results."""
    chosen = [
        *((500 + i, piece) for i, piece in enumerate(thought)),
        (CLOSE_ID, "</think>"),
        (FRAME_ID, "\n\n"),
        *((400 + i, piece) for i, piece in enumerate(verdict)),
        (EOG_ID, ""),
    ]
    positions = [
        {"id": token, "token": piece, "bytes": list(piece.encode("utf-8"))}
        for token, piece in chosen
    ]
    if thought:
        positions[0]["top_logprobs"] = [{"id": 2, "token": "NO", "logprob": -0.01}]
    if verdict:
        positions[len(thought) + 2]["top_logprobs"] = [
            {"id": i, "token": token, "logprob": score}
            for i, (token, score) in enumerate(window)
        ]
    return {
        "content": "".join(piece for _, piece in chosen),
        "tokens": [token for token, _ in chosen],
        "stop_type": "eos",
        "truncated": False,
        "completion_probabilities": positions,
        "tokens_evaluated": sent,
        "tokens_predicted": len(chosen),
        "generation_settings": {
            key: request[key] for key in (
                "grammar", "grammar_lazy", "stop", "n_predict", "n_probs",
                "post_sampling_probs", "temperature",
            )
        } | {"preserved_tokens": [CLOSE_ID]},
    }


def wire(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload).encode("utf-8")
