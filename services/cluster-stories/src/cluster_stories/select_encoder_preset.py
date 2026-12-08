"""Which pinned encoder preset does the committed cluster recipe select?"""

from pathlib import Path

from cluster_stories.load_settings import load_recipe, load_settings, resolve_config

SETTINGS = "config/cluster-stories/settings.json"


def main() -> None:
    root = Path.cwd()
    settings = load_settings(resolve_config(root, SETTINGS))
    recipe = load_recipe(root, settings)
    resolve_config(root, recipe.encoder_preset_file)
    print(recipe.encoder_preset_file)


if __name__ == "__main__":
    main()
