"""Copy the shared settings loader's named inputs for a private test checkout."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.council import CouncilConfig
from support.paths import CONFIG_DIR


def copy_config(root: Path) -> Path:
    target = root / "config"
    target.mkdir(parents=True)
    for name in (
        "idhazh.json",
        "llm_council.json",
        "sources.json",
        "taxonomy.json",
        "watchlist.json",
        "appearance.json",
        "ledgers.json",
        "cluster-stories/settings.json",
    ):
        destination = target / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(CONFIG_DIR / name, destination)
    cluster_recipe = str(
        json.loads((target / "cluster-stories" / "settings.json").read_text(encoding="utf-8"))[
            "recipe_file"
        ]
    ).removeprefix("config/")
    cluster_target = target / cluster_recipe
    cluster_target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(CONFIG_DIR / cluster_recipe, cluster_target)
    app = AppConfig.from_json((target / "idhazh.json").read_text(encoding="utf-8"))
    model = target / app.models_file
    model.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(CONFIG_DIR / app.models_file, model)
    council = CouncilConfig.model_validate_json(
        (target / "llm_council.json").read_text(encoding="utf-8")
    )
    for name in council.judge_names:
        (target / "judges").mkdir(exist_ok=True)
        source = CONFIG_DIR / "judges" / f"{name}.json"
        shutil.copyfile(source, target / "judges" / f"{name}.json")
        preset = json.loads(source.read_text(encoding="utf-8")).get("models_file")
        if preset is not None:
            shutil.copyfile(CONFIG_DIR / preset, target / preset)
    return target
