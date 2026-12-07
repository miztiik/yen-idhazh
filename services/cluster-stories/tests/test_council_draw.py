"""Can the Council bridge describe the pinned recipe and refuse requests before startup?"""

from io import BytesIO
from pathlib import Path

from cluster_stories.council_draw import DrawDescription, DrawRefused, run_bridge

ROOT = Path(__file__).resolve().parents[3]


def test_bridge_declares_recipe_and_refuses_unknown_fields_before_loading_assets() -> None:
    source = BytesIO(
        b'{"date":"2026-12-06","cutoff":"2026-12-06T23:59:59Z","articles":[],'
        b'"lower_threshold":0.7,"run_id":"2026-12-06-9","attempt":1,"gaps":[],"model":"other"}\n'
    )
    output = BytesIO()
    run_bridge(ROOT, ROOT / "unused-encoder-assets", source, output)
    described, refused = output.getvalue().splitlines()
    assert DrawDescription.model_validate_json(described).recipe.encoder.model_id
    assert DrawRefused.model_validate_json(refused).code == "INVALID_DRAW_REQUEST"
