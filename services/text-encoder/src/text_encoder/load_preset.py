"""How is the one startup preset and every named local asset verified?"""

import hashlib
from importlib.metadata import version
from pathlib import Path

from text_encoder.declare_contracts import EncoderIdentity, Preset, Settings


def load_settings(path: Path) -> Settings:
    return Settings.model_validate_json(path.read_bytes())


def load_preset(path: Path) -> Preset:
    return Preset.model_validate_json(path.read_bytes())


def preset_digest(preset: Preset) -> str:
    return hashlib.sha256(preset.model_dump_json().encode()).hexdigest()


def verify_assets(preset: Preset, root: Path) -> None:
    """Read only the finite manifest; reject links escaping its selected directory."""
    resolved = root.resolve(strict=True)
    for asset in preset.assets:
        path = (resolved / asset.path).resolve(strict=True)
        if not path.is_relative_to(resolved) or path.stat().st_size != asset.bytes:
            raise ValueError("Encoder asset size or location differs from preset")
        with path.open("rb") as stream:
            actual = hashlib.file_digest(stream, "sha256").hexdigest()
        if actual != asset.sha256:
            raise ValueError("Encoder asset hash differs from preset")
    for package, expected in preset.runtime_versions.items():
        if version(package) != expected:
            raise ValueError("Encoder runtime differs from preset")


def identify_encoder(preset: Preset) -> EncoderIdentity:
    return EncoderIdentity(
        model_id=preset.model_id,
        revision=preset.revision,
        preset_sha256=preset_digest(preset),
        runtime=preset.runtime,
        dimensions=preset.dimensions,
        max_tokens=preset.max_tokens,
    )
