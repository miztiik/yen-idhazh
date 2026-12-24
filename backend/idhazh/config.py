"""Load `config/` once, validate it, and hand it to the stages.

A stage never reads a file by itself and never reaches for an environment
variable. Everything tunable arrives here, schema-validated, so a bad config is
a startup failure with a readable message rather than a strange result four
hundred seconds into a run.

The digests of the files that were read travel with the run, because a knob
edited between two runs changes every output and is otherwise invisible. The
active model's file is one of them: it is named by `models_file` rather than
fixed, so a run that did not record it could not say which model's numbers it
read.

`load_trace_window` reads the one Gardener value a Python stage needs: how far
back the Gardener keeps traces. The Gardener itself is TypeScript and reads its
whole configuration with its own checks (`services/gardener`).

The council reads `config/llm_council.json` through `load_council`. The shared
loader carries the same model separately from `AppConfig` and records its digest.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Final

from pydantic import TypeAdapter, ValidationError

from idhazh.contracts.app_config import AppConfig, ModelsFile
from idhazh.contracts.appearance_config import AppearanceConfig
from idhazh.contracts.knobs.council import (
    CouncilConfig,
    JudgeDeclaration,
    JudgeRefusalError,
)
from idhazh.contracts.knobs.models import ModelsConfig
from idhazh.contracts.knobs.retention_window import DeclaredWindow, Window
from idhazh.contracts.knobs.summarizer_reasoning import choose_digest_thinking_close
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.contracts.run_manifest import ConfigDigest
from idhazh.contracts.sources import Sources
from idhazh.contracts.taxonomy import Taxonomy
from idhazh.contracts.watchlist import Watchlist
from idhazh.model_budget import context_tokens, reply_tokens
from idhazh.repo_paths import DEFAULT_CONFIG_DIR as DEFAULT_CONFIG_DIR
from idhazh.repo_paths import REPO_ROOT as REPO_ROOT
from idhazh.source_classification import bind_source_classification

_MODEL_POINTER: Final[TypeAdapter[str]] = TypeAdapter(ModelsFile)


_FILES: Final[tuple[str, ...]] = (
    "idhazh.json",
    "ledgers.json",
    "sources.json",
    "taxonomy.json",
    "watchlist.json",
    "llm_council.json",
)
#: Read for validation and not digested. It owns the console window every
#: cleanup age has to outlive, which the TypeScript Gardener checks against this
#: same file before it deletes anything - `AppConfig.console` is the layer under
#: it and can disagree. Its digest is not recorded because nothing in the run
#: reads a value out of it.
_APPEARANCE_FILE: Final = "appearance.json"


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


def load_models(config_dir: Path, models_file: str) -> ModelsConfig:
    """Read a caller's named preset, never the app's pointer."""
    named = _MODEL_POINTER.validate_python(models_file)
    return parse_models(named, (config_dir / named).read_text(encoding="utf-8"))


def refuse_a_trial_case_named_for_a_claimed_root(app: AppConfig) -> None:
    """A case slug may not reuse a child of `state/` owned by a ledger."""
    from idhazh.ledger.paths import claimed_roots

    case_dirname = app.run.trial_case_dirname
    if case_dirname is not None and case_dirname in claimed_roots():
        raise ValueError(
            "config/idhazh.json is refused: run.trial_case_dirname "
            f"{case_dirname!r} is a child of state/ already owned by the ledger "
            "door or a ledger family"
        )


@dataclass(frozen=True, slots=True)
class Settings:
    """Every tunable the run will consult, already validated."""

    app: AppConfig
    ledgers: LedgersConfig
    council: CouncilConfig
    models: ModelsConfig
    appearance: AppearanceConfig
    sources: Sources
    taxonomy: Taxonomy
    watchlist: Watchlist
    digests: tuple[ConfigDigest, ...]
    config_dir: Path = DEFAULT_CONFIG_DIR


def load_council(config_dir: Path = DEFAULT_CONFIG_DIR) -> CouncilConfig:
    """Read the council's own named file without loading a judge or model."""
    council = CouncilConfig.model_validate_json(
        (config_dir / "llm_council.json").read_text(encoding="utf-8")
    )
    council.bind_declarations(load_judge_declarations(config_dir, council), config_dir=config_dir)
    return council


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


def _read_ledgers(text: str) -> LedgersConfig:
    """Validate the registry this config root supplies."""
    try:
        return LedgersConfig.from_json(text)
    except ValidationError as error:
        raise ValueError(f"config/ledgers.json is refused: {error}") from error


def load(config_dir: Path = DEFAULT_CONFIG_DIR) -> Settings:
    """A fresh clone runs on the committed defaults; a missing file is a failure, not a default."""
    read = {name: (config_dir / name).read_text(encoding="utf-8") for name in _FILES}
    app = AppConfig.from_json(read["idhazh.json"])
    ledgers = _read_ledgers(read["ledgers.json"])
    council = CouncilConfig.model_validate_json(read["llm_council.json"])
    council.bind_declarations(load_judge_declarations(config_dir, council), config_dir=config_dir)
    for name in council.judge_names:
        judge_file = f"judges/{name}.json"
        read[judge_file] = (config_dir / judge_file).read_text(encoding="utf-8")
    refuse_a_trial_case_named_for_a_claimed_root(app)
    chosen = app.models_file
    read[chosen] = (config_dir / chosen).read_text(encoding="utf-8")
    models = parse_models(chosen, read[chosen])
    refuse_a_reasoning_the_model_cannot_give(app, chosen, models)
    appearance = AppearanceConfig.from_json(
        (config_dir / _APPEARANCE_FILE).read_text(encoding="utf-8")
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
        digests=tuple(
            ConfigDigest(
                path=f"config/{name}",
                sha256=hashlib.sha256(text.encode("utf-8")).hexdigest(),
            )
            for name, text in sorted(read.items())
        ),
        config_dir=config_dir,
    )
    bind_source_classification(
        taxonomy=settings.taxonomy,
        sources=settings.sources,
        watchlist=settings.watchlist,
    )
    from idhazh.telemetry.memory_control import memory_override

    return with_memory_profiling_override(settings, memory_override())


def with_memory_profiling_override(settings: Settings, override: bool | None) -> Settings:
    """Resolve the invocation's memory control once, without mutating loaded config."""
    if override is None:
        return settings
    observability = settings.app.observability.model_copy(
        update={"memory_profiling_enabled": override}
    )
    app = settings.app.model_copy(update={"observability": observability})
    return replace(settings, app=app)


#: The Gardener's declaration for traces. The TypeScript Gardener checks the whole file.
TRACES_DECLARATION: Final = f"gardener/{LedgerName.TRACES.value}.json"


def load_trace_window(config_dir: Path) -> Window:
    """How far back the Gardener keeps traces, read from their declaration."""
    text = (config_dir / TRACES_DECLARATION).read_text(encoding="utf-8")
    try:
        return DeclaredWindow.model_validate_json(text).window
    except ValidationError as error:
        raise ValueError(f"config/{TRACES_DECLARATION} is refused: {error}") from error

