"""Load `config/` once, validate every file against its contract, and hand it to a caller.

A file the loader names and cannot validate stops the run with a readable message,
rather than showing up later as a strange number in a report.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from pydantic import TypeAdapter, ValidationError

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.appearance_config import AppearanceConfig
from idhazh.contracts.knobs.council import (
    CouncilConfig,
    JudgeDeclaration,
    JudgeRefusalError,
)
from idhazh.contracts.knobs.models import ModelsConfig
from idhazh.contracts.knobs.summarizer_reasoning import choose_digest_thinking_close
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.contracts.sources import Sources
from idhazh.contracts.taxonomy import Taxonomy
from idhazh.contracts.watchlist import Watchlist
from idhazh.ledger_registry import REGISTRY_FILENAME, parse_registry
from idhazh.model_budget import context_tokens, reply_tokens
from idhazh.repo_paths import DEFAULT_CONFIG_DIR as DEFAULT_CONFIG_DIR
from idhazh.repo_paths import REPO_ROOT as REPO_ROOT
from idhazh.source_classification import bind_source_classification

_FILES: Final[tuple[str, ...]] = (
    "idhazh.json",
    REGISTRY_FILENAME,
    "sources.json",
    "taxonomy.json",
    "watchlist.json",
    "llm_council.json",
)


def refuse_a_reasoning_the_model_cannot_give(
    app: AppConfig, models_file: str, models: ModelsConfig
) -> None:
    """`summarizer_reasoning` says `on` and the preset the digest runs declares no `thinking_close`.

    Asked once, with both files in hand, because neither contract can see the other. That
    field is what the model writes when it stops thinking, so a preset without it cannot
    think, and the run would otherwise go on with thinking off while the setting says on.
    The question is `choose_digest_thinking_close`'s, which refuses; this is where an
    operator reading a message about the file they just edited meets it.
    """
    choose_digest_thinking_close(
        app.summarizer_reasoning,
        thinking_close=models.summarizer.thinking_close,
        declared_by=models_file,
    )


def load_app(config_dir: Path) -> AppConfig:
    """Read shared settings without opening the digest's model preset."""
    return AppConfig.from_json((config_dir / "idhazh.json").read_text(encoding="utf-8"))


def parse_models(models_file: str, text: str) -> ModelsConfig:
    """Validate the preset selected by a caller's model pointer."""
    try:
        models = ModelsConfig.from_json(text)
        context_tokens(models.summarizer.server)
        reply_tokens(models.summarizer.sampling)
    except ValueError as error:
        raise ValueError(f"config/{models_file} is refused: {error}") from error
    return models


@dataclass(frozen=True, slots=True)
class Settings:
    """Every tunable, already validated."""

    app: AppConfig
    ledgers: LedgersConfig
    council: CouncilConfig
    models: ModelsConfig
    appearance: AppearanceConfig
    sources: Sources
    taxonomy: Taxonomy
    watchlist: Watchlist
    config_dir: Path = DEFAULT_CONFIG_DIR


def load_judge_declarations(
    config_dir: Path, council: CouncilConfig
) -> dict[str, JudgeDeclaration]:
    """Read only the council's two keys from each named judge file."""
    declarations: dict[str, JudgeDeclaration] = {}
    for name in council.judge_names:
        path = config_dir / "judges" / f"{name}.json"
        try:
            raw = TypeAdapter(dict[str, object]).validate_python(
                json.loads(path.read_text(encoding="utf-8"))
            )
            declarations[name] = JudgeDeclaration.model_validate(
                {key: raw[key] for key in JudgeDeclaration.model_fields if key in raw}
            )
        except (OSError, ValidationError, json.JSONDecodeError) as error:
            raise JudgeRefusalError(name, f"config/judges/{name}.json is refused") from error
    return declarations


def load(config_dir: Path = DEFAULT_CONFIG_DIR) -> Settings:
    """A fresh clone runs on the committed defaults; a missing file is a failure, not a default."""
    read = {name: (config_dir / name).read_text(encoding="utf-8") for name in _FILES}
    app = AppConfig.from_json(read["idhazh.json"])
    ledgers = parse_registry(read[REGISTRY_FILENAME])
    council = CouncilConfig.model_validate_json(read["llm_council.json"])
    council.bind_declarations(load_judge_declarations(config_dir, council), config_dir=config_dir)
    chosen = app.models_file
    models = parse_models(chosen, (config_dir / chosen).read_text(encoding="utf-8"))
    refuse_a_reasoning_the_model_cannot_give(app, chosen, models)
    appearance = AppearanceConfig.from_json(
        (config_dir / "appearance.json").read_text(encoding="utf-8")
    )
    settings = Settings(
        app=app,
        ledgers=ledgers,
        council=council,
        models=models,
        appearance=appearance,
        sources=Sources.from_json(read["sources.json"]),
        taxonomy=Taxonomy.from_json(read["taxonomy.json"]),
        watchlist=Watchlist.from_json(read["watchlist.json"]),
        config_dir=config_dir,
    )
    bind_source_classification(
        taxonomy=settings.taxonomy,
        sources=settings.sources,
        watchlist=settings.watchlist,
    )
    return settings
