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


@pytest.mark.parametrize("field", sorted(PipelineInputs.model_fields.keys() - {"model_observation"}))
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


def test_observed_companions_compare_bytes_without_inventing_a_historical_baseline() -> None:
    historical = recorded_inputs()
    primary = {
        "repo": "fixture/weights", "file": "model.gguf", "revision": "a" * 40,
        "byte_count": 100, "content_id": {"kind": "sha256", "digest": historical.model_sha256},
    }

    def observed(revision: str, digest: str | None) -> PipelineInputs:
        files = [primary] if digest is None else [primary, {
            "repo": "fixture/adapter", "file": "chat_template.jinja", "revision": revision,
            "byte_count": 10, "content_id": {"kind": "git-blob", "digest": digest},
        }]
        return PipelineInputs.model_validate(historical.model_dump() | {"model_observation": {
            "version": "2026-12-22", "models_file": "models/example.json", "model_id": "example",
            "preset_sha256": "b" * 64, "files": files,
        }})

    before = observed("c" * 40, "d" * 40)
    same = observed("e" * 40, "d" * 40)
    changed = observed("e" * 40, "f" * 40)
    single = observed("e" * 40, None)
    assert before.changed_inputs(historical) == historical.changed_inputs(before) == ()
    assert same.changed_inputs(before) == ()
    assert changed.changed_inputs(same) == ("model_observation",)
    assert single.changed_inputs(changed) == ("model_observation",)
    assert changed.changed_inputs(single) == ("model_observation",)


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
