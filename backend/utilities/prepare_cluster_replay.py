"""How are isolated replay settings prepared without modifying any live recipe?"""

import json
from pathlib import Path

from cluster_stories.declare_contracts import Recipe
from cluster_stories.load_settings import load_recipe, load_settings
from text_encoder.load_preset import load_settings as load_encoder_settings

from idhazh.atomic_write import write_atomic, write_atomic_bytes
from idhazh.contracts.story_cluster_replay import ReplaySettings


def prepare_arm(
    root: Path, temporary: Path, settings: ReplaySettings, preset_file: str, arm: str,
) -> tuple[Path, Recipe]:
    cluster = load_settings(root / settings.cluster_settings_file)
    recipe = load_recipe(root, cluster)
    if arm != "headline-summary":
        sentence_recipe = Recipe.model_validate_json(
            (root / settings.sentence_recipe_file).read_bytes(),
        )
        if (
            sentence_recipe.policy != recipe.policy
            or sentence_recipe.window_hours != recipe.window_hours
            or sentence_recipe.time_weight != recipe.time_weight
            or sentence_recipe.group_identical_titles != recipe.group_identical_titles
        ):
            raise ValueError("Sentence arms must retain the full-text policy and eligibility")
        recipe = sentence_recipe
    values = recipe.model_dump(mode="json")
    values.update({"encoder_preset_file": preset_file, "representation": arm})
    recipe = Recipe.model_validate_json(json.dumps(values))
    cluster = cluster.model_copy(update={
        "request_timeout_ms": settings.request_timeout_ms,
        "max_work_texts": settings.max_work_texts,
    })
    encoder = load_encoder_settings(root / cluster.encoder_settings_file)
    write_atomic(temporary / cluster.encoder_settings_file, encoder.model_dump_json())
    write_atomic(temporary / cluster.recipe_file, recipe.model_dump_json())
    write_atomic_bytes(temporary / preset_file, (root / preset_file).read_bytes())
    write_atomic_bytes(
        temporary / "config/text-analysis/settings.json",
        (root / "config/text-analysis/settings.json").read_bytes(),
    )
    path = temporary / settings.cluster_settings_file
    write_atomic(path, cluster.model_dump_json())
    return path, recipe
