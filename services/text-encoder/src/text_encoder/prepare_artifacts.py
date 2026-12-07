"""How are the selected encoder's pinned assets acquired and verified?"""

from pathlib import Path

from huggingface_hub import hf_hub_download

from text_encoder.load_preset import load_preset, verify_assets


def prepare_artifacts(preset_file: Path, assets: Path) -> None:
    preset = load_preset(preset_file)
    if preset.runtime == "onnx-replay":
        raise ValueError("Replay uses the checked-in assets, never a download")
    for asset in preset.assets:
        hf_hub_download(
            preset.model_id, asset.path, revision=preset.revision, local_dir=assets
        )
    verify_assets(preset, assets)
