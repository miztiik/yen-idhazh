"""Does cluster startup verify a private binding against the exact selected preset?"""

import hashlib
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from cluster_stories.declare_encoder_client_contracts import EncoderBinding
from cluster_stories.read_encoder import EncoderOwnershipError, read_encoder_binding

PRESET_FILE = "config/text-encoder/presets/example.json"
PRESET_BYTES = b'{\n  "preset": "read as bytes"\n}\n'


def binding_data() -> dict[str, object]:
    return {
        "version": "2026-12-08",
        "origin": "http://127.0.0.1:8796",
        "pid": 13,
        "lease": "a1" * 32,
        "preset_file": PRESET_FILE,
        "encoder": {
            "model_id": "owner/export",
            "revision": "a" * 40,
            "preset_sha256": hashlib.sha256(PRESET_BYTES).hexdigest(),
            "runtime": "transformers-js-onnx-fp32",
            "dimensions": 768,
            "max_tokens": 2048,
        },
        "request_timeout_ms": 30000,
        "max_response_bytes": 100000,
    }


def test_binding_requires_exact_recipe_path_and_preset_bytes(tmp_path: Path) -> None:
    preset = tmp_path / PRESET_FILE
    preset.parent.mkdir(parents=True)
    preset.write_bytes(PRESET_BYTES)
    binding = tmp_path / "binding.json"
    binding.write_text(json.dumps(binding_data()), encoding="utf-8")

    assert read_encoder_binding(tmp_path, PRESET_FILE, binding).pid == binding_data()["pid"]
    with pytest.raises(EncoderOwnershipError, match="differs from the cluster recipe"):
        read_encoder_binding(tmp_path, "config/text-encoder/presets/other.json", binding)

    preset.write_bytes(PRESET_BYTES + b"\n")
    with pytest.raises(EncoderOwnershipError, match="preset bytes differ"):
        read_encoder_binding(tmp_path, PRESET_FILE, binding)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("origin", "http://example.test:8796"),
        ("origin", "http://127.0.0.1:8796@other.test"),
        ("origin", "http://[::1]:65536"),
        ("origin", "http://127.0.0.1:8796/encode-texts"),
        ("preset_file", "config/text-encoder/presets/../example.json"),
        ("pid", "13"),
    ],
)
def test_binding_rejects_untrusted_origin_path_and_identity_types(field: str, value: str) -> None:
    with pytest.raises(ValidationError):
        EncoderBinding.model_validate_json(json.dumps(binding_data() | {field: value}))
