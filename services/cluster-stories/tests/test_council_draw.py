"""Can the Council bridge describe the pinned recipe and refuse requests before startup?"""

import hashlib
import json
from io import BytesIO
from pathlib import Path

from cluster_stories.council_draw import DrawDescription, DrawRefused, run_bridge
from cluster_stories.declare_encoder_client_contracts import EncoderBinding
from cluster_stories.load_settings import load_recipe, load_settings

ROOT = Path(__file__).resolve().parents[3]


def test_bridge_declares_bound_recipe_and_refuses_unknown_fields_before_startup(
    tmp_path: Path,
) -> None:
    recipe = load_recipe(ROOT, load_settings(ROOT / "config/cluster-stories/settings.json"))
    raw = (ROOT / recipe.encoder_preset_file).read_bytes()
    preset = json.loads(raw)
    identity_fields = ("model_id", "revision", "runtime", "dimensions", "max_tokens")
    binding = EncoderBinding.model_validate(
        {
            "version": preset["version"],
            "origin": "http://127.0.0.1:1",
            "pid": 1,
            "lease": "a1" * 32,
            "preset_file": recipe.encoder_preset_file,
            "encoder": {field: preset[field] for field in identity_fields}
            | {"preset_sha256": hashlib.sha256(raw).hexdigest()},
            "request_timeout_ms": 1,
            "max_response_bytes": 4096,
        }
    )
    binding_file = tmp_path / "encoder-binding.json"
    binding_file.write_text(binding.model_dump_json(), encoding="utf-8")
    source = BytesIO(
        b'{"date":"2026-12-06","cutoff":"2026-12-06T23:59:59Z","articles":[],'
        b'"lower_threshold":0.7,"run_id":"2026-12-06-9","attempt":1,"gaps":[],"model":"other"}\n'
    )
    output = BytesIO()
    run_bridge(ROOT, binding_file, source, output)
    described, refused = output.getvalue().splitlines()
    assert DrawDescription.model_validate_json(described).recipe.encoder == binding.encoder
    assert DrawRefused.model_validate_json(refused).code == "INVALID_DRAW_REQUEST"
