"""Which committed recipe and encoder identity must the Digest client verify?"""

import hashlib
from pathlib import Path

from cluster_stories.declare_contracts import Recipe, RecipeIdentity, Settings
from cluster_stories.declare_encoder_client_contracts import EncoderIdentity

CLUSTER_SETTINGS = "config/cluster-stories/settings.json"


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


def identify_recipe(recipe: Recipe, encoder: EncoderIdentity) -> RecipeIdentity:
    return RecipeIdentity(
        recipe_sha256=hashlib.sha256(recipe.model_dump_json().encode()).hexdigest(),
        encoder=encoder,
    )
