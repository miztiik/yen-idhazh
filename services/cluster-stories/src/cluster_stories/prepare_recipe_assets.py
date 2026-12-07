"""Which single pinned asset set does this job's committed recipe require?"""

import argparse
from pathlib import Path

from cluster_stories.load_settings import load_recipe, load_settings, resolve_config

SETTINGS = "config/cluster-stories/settings.json"


def main() -> None:
    from text_encoder.prepare_artifacts import prepare_artifacts

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    root = Path.cwd()
    settings = load_settings(resolve_config(root, SETTINGS))
    recipe = load_recipe(root, settings)
    prepare_artifacts(resolve_config(root, recipe.encoder_preset_file), args.assets)


if __name__ == "__main__":
    main()
