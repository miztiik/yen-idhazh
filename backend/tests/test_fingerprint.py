"""Historical fingerprint fields still migrate and compare in read-only consumers."""

from __future__ import annotations

import pytest

from idhazh.contracts.fingerprint import PipelineInputs

pytestmark = pytest.mark.contract


def recorded_inputs() -> PipelineInputs:
    return PipelineInputs(
        model_sha256="b" * 64,
        quantisation="Q4_K_M",
        runtime_build="b4200",
        chat_template_sha256="c" * 64,
        prompt_sha256="d" * 64,
        output_schema_sha256="e" * 64,
        truncation_cap_tokens=2500,
        sampling={"temperature": "0.2000"},
        runtime_flags={"-ctk": "q8_0"},
        n_ctx=4096,
        n_batch=512,
        n_ubatch=128,
        n_threads=2,
        runner_class="local/test/x64",
        extractor_version="trafilatura-2.0.0",
        sanitizer_version="idhazh-sanitizer-1",
    )


@pytest.mark.parametrize("field", sorted(PipelineInputs.model_fields))
def test_every_declared_input_is_named_when_it_moves(field: str) -> None:
    previous = recorded_inputs()
    value = getattr(previous, field)
    changed: object
    if isinstance(value, dict):
        changed = value | {"changed_key": "present"}
    elif isinstance(value, int):
        changed = value + 1
    elif field.endswith("_sha256"):
        changed = "f" * 64
    else:
        changed = "changed"
    moved = PipelineInputs.model_validate(previous.model_dump() | {field: changed})
    assert moved.changed_inputs(previous) == (field,)


def test_a_day_written_under_the_joined_spelling_still_reads() -> None:
    read = PipelineInputs.model_validate(
        recorded_inputs().model_dump(mode="json")
        | {
            "sampling": "temperature=0.2000;top_p=1.0000;seed=0;max_answer_tokens=900",
            "runtime_flags": "cache_type_k=q8_0;flash_attention=on;n_parallel=1;jinja=True",
        }
    )
    assert read.sampling["temperature"] == "0.2000"
    assert read.sampling["max_answer_tokens"] == "900"
    assert read.runtime_flags["-ctk"] == "q8_0"
    assert read.runtime_flags["-fa"] == "on"
    assert read.runtime_flags["--jinja"] == "set"
    assert read.runtime_flags["--no-jinja"] == "runtime-default"
