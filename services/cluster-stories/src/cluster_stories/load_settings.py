"""Which committed recipe and encoder identity may this listener execute?"""

import hashlib
from pathlib import Path

from text_encoder.load_preset import identify_encoder, load_preset

from cluster_stories.declare_contracts import Recipe, RecipeIdentity, Settings


def load_settings(path: Path) -> Settings:
    return Settings.model_validate_json(path.read_bytes())


def resolve_config(root: Path, relative: str) -> Path:
    config = (root / "config").resolve(strict=True)
    selected = (root / relative).resolve(strict=True)
    if not selected.is_relative_to(config):
        raise ValueError("Selected config must remain inside committed config")
    return selected


def load_recipe(root: Path, settings: Settings) -> Recipe:
    return Recipe.model_validate_json(resolve_config(root, settings.recipe_file).read_bytes())


def identify_recipe(root: Path, recipe: Recipe) -> RecipeIdentity:
    content = (
        recipe.model_dump_json(exclude={"sentences"})
        if recipe.version == "2026-12-06"
        else recipe.model_dump_json()
    )
    return RecipeIdentity(
        recipe_sha256=hashlib.sha256(content.encode()).hexdigest(),
        encoder=identify_encoder(load_preset(resolve_config(root, recipe.encoder_preset_file))),
    )
