"""Do the recorded encoder study payloads still load under their contracts?"""

from __future__ import annotations

import pytest
from support.paths import CONTRACT_FIXTURES_DIR, read_text

from idhazh.contracts.base import Contract
from idhazh.contracts.story_encoder_candidate import (
    CandidateVectorState,
    CandidateVectorUnit,
    PinnedEncoderCandidate,
)


@pytest.mark.parametrize(
    ("contract", "name"),
    [
        (PinnedEncoderCandidate, "story-pinned-encoder-candidate/generated-unknown-legacy-control.json"),
        (CandidateVectorState, "story-candidate-vector-state/generated-new-candidate-only.json"),
        (CandidateVectorUnit, "story-candidate-vector-unit/generated-float32-unit.json"),
    ],
)
def test_a_recorded_study_payload_still_loads(contract: type[Contract], name: str) -> None:
    contract.from_json(read_text(CONTRACT_FIXTURES_DIR / name))
