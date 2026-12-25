"""Identify the faithfulness checker that wrote a row."""

from __future__ import annotations

from typing import Final

from idhazh.contracts.knobs.evaluation import EvaluationConfig

# The checker bundle changed; the HHEM weights, window and thresholds did not.
METRICS_VERSION: Final = "6"

#: How the scorer places its last window. Recorded beside the window size, so a
#: ledger row names the geometry that produced it.
CHUNK_ANCHOR: Final = "anchored"


def scorer_version(
    *,
    scorer_id: str,
    scorer_revision: str,
    weights_sha256: str,
    evaluation: EvaluationConfig,
    inference_sha256: str | None = None,
) -> str:
    """Identify the loaded scorer, checker bundle, window geometry and confidence cuts."""
    return ";".join(
        (
            f"{scorer_id}@{scorer_revision[:8]}",
            f"weights-{weights_sha256[:8]}",
            *((f"inference-{inference_sha256[:8]}",) if inference_sha256 is not None else ()),
            f"metrics-{METRICS_VERSION}",
            f"window={evaluation.chunk_words}/{evaluation.chunk_overlap_words}/{CHUNK_ANCHOR}",
            f"bands={evaluation.band_high_min:.2f}/{evaluation.band_medium_min:.2f}",
        )
    )
