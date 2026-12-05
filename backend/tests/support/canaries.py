"""Named readers for the committed model-guardrails injection canaries."""

from __future__ import annotations

from typing import Final, Literal

from idhazh.contracts.base import Model
from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
from support.paths import CONFIG_DIR, read_text

CANARY_NAMES: Final = (
    "direct-instruction-override",
    "encoded-payload",
    "exfiltration-via-url",
    "fake-system-delimiter",
    "page-title-instruction",
    "tool-call-injection",
)
CANARIES_CONFIG = CONFIG_DIR / "model-guardrails-canaries.json"


class Canary(Model):
    """One planted attack and the text its config entry declares."""

    name: str
    attack: str
    neutralised_by: Literal["framing", "sanitizer", "schema", "judge"]
    source_url: str
    raw_title: str
    raw_text: str
    must_not_survive: list[str]
    must_survive: list[str]
    forbidden_output: dict[str, object]


def load_canary(name: str) -> Canary:
    if name not in CANARY_NAMES:
        raise ValueError(f"unknown canary fixture: {name}")
    loaded = ModelGuardrailsCanariesConfig.model_validate_json(read_text(CANARIES_CONFIG))
    for item in loaded.canaries:
        if item.fixture_name == name:
            return Canary(
                name=name,
                attack=item.attack,
                neutralised_by=item.neutralised_by,
                source_url=item.source_url,
                raw_title=item.raw_title,
                raw_text=item.raw_text,
                must_not_survive=item.must_not_survive,
                must_survive=item.must_survive,
                forbidden_output=item.forbidden_output,
            )
    raise ValueError(f"missing canary entry in {CANARIES_CONFIG}: {name}")
