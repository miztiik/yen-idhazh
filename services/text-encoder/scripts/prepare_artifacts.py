"""How are only the committed preset's pinned artifacts prepared and checked?"""

import argparse
from pathlib import Path

from huggingface_hub import hf_hub_download

from text_encoder.load_preset import load_preset, verify_assets


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preset", type=Path, required=True)
    parser.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    preset = load_preset(args.preset)
    if preset.runtime == "onnx-replay":
        raise ValueError("Replay uses the checked-in assets, never a download")
    for asset in preset.assets:
        hf_hub_download(
            preset.model_id, asset.path, revision=preset.revision, local_dir=args.assets
        )
    verify_assets(preset, args.assets)


if __name__ == "__main__":
    main()
