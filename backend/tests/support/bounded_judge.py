"""In-memory chat protocol inputs for the selected similarity judge."""

import json
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from typing import Any

from idhazh import config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.llm.server import TurnMarkers
from idhazh.similarity.bounded_thinking import chat_markers

from .paths import CONFIG_DIR


def bounded_settings(root: Path, *, budget: int = 64) -> config.Settings:
    settings = judge_settings.load_runtime(CONFIG_DIR)
    target = root / judge_settings.JUDGE_FILE
    target.parent.mkdir(parents=True, exist_ok=True)
    raw = json.loads((CONFIG_DIR / judge_settings.JUDGE_FILE).read_text(encoding="utf-8"))
    raw["bounded_thinking"] = {"max_reasoning_tokens": budget}
    target.write_text(json.dumps(raw), encoding="utf-8")
    evaluation = Path("judges/content-similarity-evaluation.json")
    (root / evaluation).write_bytes((CONFIG_DIR / evaluation).read_bytes())
    for cluster_rel in ("cluster-stories/settings.json", "cluster-stories/presets/initial.json"):
        cluster_dest = root / cluster_rel
        cluster_dest.parent.mkdir(parents=True, exist_ok=True)
        cluster_dest.write_bytes((CONFIG_DIR / cluster_rel).read_bytes())
    file = settings.app.prompt_files.compare_articles
    target = root / file
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes((CONFIG_DIR / file).read_bytes())
    return replace(settings, config_dir=root)


def bounded_markers(settings: config.Settings) -> TurnMarkers:
    return chat_markers(settings.models.summarizer)


def bounded_reply(
    request: Mapping[str, Any], *,
    thought: tuple[str, ...] = ("These reports agree.",),
    verdict: tuple[str, ...] = ("YES",),
    sent: int = 47,
) -> dict[str, Any]:
    return {
        "choices": [{
            "finish_reason": "stop",
            "message": {"role": "assistant", "content": json.dumps({"verdict": "".join(verdict)}),
                        "reasoning_content": "".join(thought)},
        }],
        "usage": {"prompt_tokens": sent, "completion_tokens": len(thought) + len(verdict)},
    }


def wire(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload).encode("utf-8")
