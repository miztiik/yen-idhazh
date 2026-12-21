"""Can a closing observation claim only the readings its runtime reported?"""

from pathlib import Path

import pytest
from support.paths import FIXTURES_DIR

from idhazh.llm.serving_metrics import (
    retain_serving_capture,
    server_prompt_totals,
    serving_measurement,
)


def test_generation_only_preserves_zero_and_does_not_invent_a_weights_clock() -> None:
    text = "llamacpp:tokens_predicted_total 0\nllamacpp:tokens_predicted_seconds_total 0.0\n"
    measured = serving_measurement(text, subject_id="summary", outcome="success")
    assert measured is not None
    assert (measured["llamacpp:tokens_predicted_total"], measured["llamacpp:tokens_predicted_seconds_total"]) == (0, 0.0)
    assert (measured["llamacpp:prompt_tokens_total"], measured["llamacpp:prompt_seconds_total"]) == (None, None)
    assert measured["model_load_ms"] is None
    assert "elapsed_ms" not in measured


def test_partial_capture_preserves_legacy_diagnostics_but_not_a_serving_row(tmp_path: Path) -> None:
    raw = (
        b"llamacpp:prompt_tokens_total 100\n"
        b"llamacpp:n_tokens_max 4096\n"
        b"llamacpp:n_busy_slots_per_decode 1.0\n"
    )
    path = tmp_path / "llama-metrics.prom"
    measurement = retain_serving_capture(
        path, raw, subject_id="summary", outcome="success",
        started_at="2026-11-26T00:00:00Z", finished_at="2026-11-26T00:00:01Z",
    )
    assert measurement is None
    assert path.read_bytes() == raw
    assert server_prompt_totals(path.read_text(encoding="utf-8")) == (100, None)


def test_an_ambiguous_final_read_cannot_be_filed() -> None:
    tokens = "llamacpp:prompt_tokens_total 100\n"
    with pytest.raises(ValueError, match="duplicate llamacpp:prompt_tokens_total"):
        serving_measurement(
            tokens + tokens + "llamacpp:prompt_seconds_total 1\n",
            subject_id="summary", outcome="error",
        )
    with pytest.raises(ValueError, match="invalid llamacpp:prompt_seconds_total"):
        serving_measurement(
            tokens + "llamacpp:prompt_seconds_total Inf\n",
            subject_id="summary", outcome="error",
        )


@pytest.mark.parametrize("generation", [
    "",
    "llamacpp:tokens_predicted_total 23\n",
    "llamacpp:tokens_predicted_total 23.5\nllamacpp:tokens_predicted_seconds_total 0.25\n",
    "llamacpp:tokens_predicted_total 23\nllamacpp:tokens_predicted_seconds_total Inf\n",
    "llamacpp:tokens_predicted_total 23\nllamacpp:tokens_predicted_total 24\n"
    "llamacpp:tokens_predicted_seconds_total 0.25\n",
])
def test_unavailable_generation_does_not_discard_prompt_totals(generation: str) -> None:
    measured = serving_measurement(
        "llamacpp:prompt_tokens_total 100\nllamacpp:prompt_seconds_total 1\n" + generation,
        subject_id="summary", outcome="error",
    )
    assert measured is not None
    assert (measured["llamacpp:prompt_tokens_total"], measured["llamacpp:prompt_seconds_total"]) == (100, 1)
    assert (measured["llamacpp:tokens_predicted_total"], measured["llamacpp:tokens_predicted_seconds_total"]) == (None, None)


def test_recorded_server_metrics_keep_prompt_and_generation_values() -> None:
    scrape = FIXTURES_DIR / "runtime" / "2026-08-26-5-shard-0.prom"
    text = scrape.read_text(encoding="utf-8")
    assert server_prompt_totals(text) == (30538, 2795.15)
    measured = serving_measurement(text, subject_id="summary", outcome="success")
    assert measured is not None
    assert measured["model_load_ms"] is None
    assert (measured["llamacpp:prompt_tokens_total"], measured["llamacpp:prompt_seconds_total"]) == (30538, 2795.15)
    assert (measured["llamacpp:tokens_predicted_total"], measured["llamacpp:tokens_predicted_seconds_total"]) == (8684, 1696.61)


def test_council_context_peak_can_be_the_only_observation() -> None:
    measured = serving_measurement(
        "llamacpp:n_tokens_max 1.234e+03\n", subject_id="judge", outcome="error",
        observe_context_peak=True,
    )
    assert measured is not None
    assert measured["llamacpp:n_tokens_max"] == 1234
    assert measured["llamacpp:prompt_tokens_total"] is None


@pytest.mark.parametrize("peak", ["", "llamacpp:n_tokens_max 0\n", "llamacpp:n_tokens_max 20.5\n"])
def test_unobserved_context_is_not_a_peak_or_a_missing_speed(peak: str) -> None:
    measured = serving_measurement(
        "llamacpp:prompt_tokens_total 50\nllamacpp:prompt_seconds_total 1\n" + peak,
        subject_id="judge", outcome="success", observe_context_peak=True,
    )
    assert measured is not None
    assert measured["llamacpp:n_tokens_max"] is None
    assert measured["llamacpp:prompt_tokens_total"] == 50
