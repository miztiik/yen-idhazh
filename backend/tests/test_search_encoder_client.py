"""Does Python get search vectors from the owned process, and fail loudly without one?

Every test that encodes runs the real TypeScript search process on the committed model, once
per pytest worker (`real_search_encoder`). The few answers the real process cannot be made
to give - one that is not an answer, one with the wrong count - come from a loopback listener
that plays them back.
"""

from __future__ import annotations

import json
import math
import time
from pathlib import Path
from typing import Any

import pytest
from support.paths import CONFIG_DIR
from support.search_encoder_service import LoopbackListener, SearchEncoderServer, http_response

from idhazh import ask_search_encoder
from idhazh.ask_search_encoder import (
    SEARCH_ENCODER_BINDING_VARIABLE,
    SearchEncoderClient,
    SearchEncoderError,
    read_listener_address,
)
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.search_encoder_binding import SEARCH_MIN_TOKENS
from idhazh.declare_encoder_protocol import Encoder
from idhazh.pack_vectors import DIMENSIONS, cosine, from_base64, to_base64
from idhazh.run_optional_step import OptionalStep

CAP = AssistConfig().max_tokens
MAX_TEXT_CHARS = json.loads(
    (CONFIG_DIR / "text-encoder" / "search-settings.json").read_text(encoding="utf-8")
)["max_text_chars"]
PLANTED = "planted-by-the-test-and-never-to-be-written-down"
CORPUS = [
    "India added 15,400 megawatts of solar capacity, its biggest year yet.",
    "The central bank held interest rates steady for a fourth meeting.",
    "A new open-weights language model was released under a permissive licence.",
]


@pytest.fixture
def encoder(real_search_encoder: SearchEncoderServer) -> SearchEncoderClient:
    return SearchEncoderClient(max_tokens=CAP)


def bind(monkeypatch: pytest.MonkeyPatch, binding: dict[str, Any]) -> None:
    monkeypatch.setenv(SEARCH_ENCODER_BINDING_VARIABLE, json.dumps(binding))


def test_it_returns_one_unit_vector_per_text_in_order(encoder: SearchEncoderClient) -> None:
    as_the_protocol_callers_take: Encoder = encoder
    vectors = as_the_protocol_callers_take.encode(CORPUS)

    assert len(vectors) == len(CORPUS)
    for vector in vectors:
        assert len(vector) == DIMENSIONS
        assert math.isclose(math.sqrt(sum(value * value for value in vector)), 1.0, rel_tol=1e-4)
    # The process answers a text the same whichever texts travel with it, so only a client
    # that reordered its answers could disagree with a text encoded alone.
    assert [encoder.encode([text])[0] for text in CORPUS] == vectors


def test_a_batch_past_max_texts_goes_in_several_requests(
    real_search_encoder: SearchEncoderServer, encoder: SearchEncoderClient
) -> None:
    per_request = real_search_encoder.binding()["limits"]["max_texts"]
    texts = [
        f"Item {index} of a batch longer than one request." for index in range(per_request + 1)
    ]

    vectors = encoder.encode(texts)

    assert len(vectors) == len(texts)
    assert vectors[0] == encoder.encode([texts[0]])[0]
    assert vectors[-1] == encoder.encode([texts[-1]])[0]


def test_encoding_nothing_asks_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)

    assert SearchEncoderClient(max_tokens=CAP).encode([]) == []


def test_a_query_retrieves_the_item_it_is_about(encoder: SearchEncoderClient) -> None:
    vectors = encoder.encode(CORPUS)
    query = encoder.encode(["renewable energy growth"])[0]

    scores = [cosine(query, vector) for vector in vectors]

    assert scores.index(max(scores)) == 0


def test_an_unrelated_query_scores_lower_than_a_related_one(encoder: SearchEncoderClient) -> None:
    vectors = encoder.encode(CORPUS)
    rates = encoder.encode(["central bank interest rate decision"])[0]

    assert cosine(rates, vectors[1]) > cosine(rates, vectors[0])


def test_ranking_survives_quantisation(encoder: SearchEncoderClient) -> None:
    vectors = encoder.encode(CORPUS)
    query = encoder.encode(["renewable energy growth"])[0]

    exact = sorted(range(len(CORPUS)), key=lambda index: -cosine(query, vectors[index]))
    restored = [from_base64(to_base64(vector)) for vector in vectors]
    after = sorted(range(len(CORPUS)), key=lambda index: -cosine(query, restored[index]))

    assert exact == after
    # The exact path a browser walks. A dtype or endianness mistake scores near zero, not near one;
    # the bar sits just below the 0.9990 measured on real summaries.
    assert all(
        cosine(vector, back) > 0.998 for vector, back in zip(vectors, restored, strict=True)
    )


def test_a_refusal_names_its_code_and_nothing_that_was_sent(
    real_search_encoder: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    binding = real_search_encoder.binding()
    binding["lease"] = "00" * 32
    bind(monkeypatch, binding)

    with pytest.raises(SearchEncoderError, match="LEASE_FORBIDDEN") as raised:
        SearchEncoderClient(max_tokens=CAP).encode([PLANTED])

    assert PLANTED not in str(raised.value)
    # A ValueError is what validators and `except ValueError` sites treat as bad input.
    assert not isinstance(raised.value, ValueError)


@pytest.mark.parametrize(
    ("text", "code"), [("   ", "EMPTY_TEXT"), ("x" * (MAX_TEXT_CHARS + 1), "TEXT_TOO_LARGE")]
)
def test_one_skipped_text_fails_the_whole_request(
    encoder: SearchEncoderClient, text: str, code: str
) -> None:
    with pytest.raises(SearchEncoderError, match=f"skipped text 1: {code}"):
        encoder.encode(["a text that is encoded", text])


def test_a_listener_that_never_answers_times_out(
    real_search_encoder: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    binding = real_search_encoder.binding()
    binding["limits"]["request_timeout_ms"] = 200
    bind(monkeypatch, binding)
    silent = LoopbackListener()
    began = time.monotonic()
    try:
        ask_search_encoder.use_test_listener(lambda: silent.origin)
        with pytest.raises(SearchEncoderError, match="no answer from the search encoder") as raised:
            SearchEncoderClient(max_tokens=CAP).encode([PLANTED])
    finally:
        silent.close()

    assert isinstance(raised.value.__cause__, TimeoutError)
    assert PLANTED not in str(raised.value)
    # The binding's 0.2 s is what is waited, not the 120 s a committed run is given.
    assert time.monotonic() - began < 30


def test_an_answer_past_its_byte_bound_is_refused(
    real_search_encoder: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    binding = real_search_encoder.binding()
    binding["limits"]["max_response_bytes"] = 1024
    bind(monkeypatch, binding)

    with pytest.raises(SearchEncoderError, match="max_response_bytes"):
        SearchEncoderClient(max_tokens=CAP).encode(CORPUS)


ONE_VECTOR = {"status": "encoded", "tokens_in": 3, "vector": [0.05] * DIMENSIONS}


@pytest.mark.parametrize(
    ("status", "body", "said"),
    [
        (200, b"<html>not an answer</html>", "was not a valid answer"),
        (
            200,
            json.dumps({"version": "2026-12-17", "results": [ONE_VECTOR]}).encode(),
            "1 results for 2 texts",
        ),
        (
            503,
            json.dumps({"version": "2026-12-17", "status": "refused", "code": "BUSY"}).encode(),
            "BUSY",
        ),
        (502, b"<html>a proxy</html>", "HTTP 502"),
    ],
)
def test_every_answer_that_is_not_usable_is_a_process_failure_and_not_bad_input(
    real_search_encoder: SearchEncoderServer, status: int, body: bytes, said: str
) -> None:
    played_back = LoopbackListener(http_response(status, body))
    try:
        ask_search_encoder.use_test_listener(lambda: played_back.origin)
        with pytest.raises(SearchEncoderError, match=said) as raised:
            SearchEncoderClient(max_tokens=CAP).encode(["one text", "another text"])
    finally:
        played_back.close()

    assert not isinstance(raised.value, ValueError)


def test_a_run_with_no_process_fails_at_its_first_call_inside_an_optional_step(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)
    client = SearchEncoderClient(max_tokens=CAP)
    step = OptionalStep("search-vectors")

    assert step.attempt(lambda: client.encode(["one text"]), otherwise=None) is None
    assert step.dropped
    with pytest.raises(SearchEncoderError, match=r"run-search-encoder-task\.ts"):
        client.encode(["one text"])


def test_weights_other_than_the_committed_ones_fail_outside_an_optional_step(
    real_search_encoder: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    SearchEncoderClient(max_tokens=CAP)
    binding = real_search_encoder.binding()
    binding["encoder"]["weights_sha256"] = "0" * 64
    bind(monkeypatch, binding)
    step = OptionalStep("search-vectors")

    with pytest.raises(ValueError, match="weights_sha256") as raised:
        client = SearchEncoderClient(max_tokens=CAP)
        step.attempt(lambda: client.encode(["one text"]), otherwise=None)

    assert not isinstance(raised.value, SearchEncoderError)
    assert not step.dropped


def test_a_cap_the_model_cannot_read_fails_when_the_client_is_built(
    real_search_encoder: SearchEncoderServer,
) -> None:
    capacity = real_search_encoder.binding()["limits"]["max_tokens"]

    for cap in (SEARCH_MIN_TOKENS - 1, capacity + 1):
        with pytest.raises(ValueError, match="max_tokens"):
            SearchEncoderClient(max_tokens=cap)


def test_a_binding_that_is_not_the_copied_shape_fails_without_printing_the_lease(
    real_search_encoder: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    binding = real_search_encoder.binding()
    binding["lease"] = PLANTED
    bind(monkeypatch, binding)

    with pytest.raises(ValueError, match="lease") as raised:
        SearchEncoderClient(max_tokens=CAP)

    assert PLANTED not in str(raised.value)
    assert not isinstance(raised.value, SearchEncoderError)


def test_the_committed_address_is_the_search_encoders_loopback_address() -> None:
    declared = json.loads((CONFIG_DIR / "hono-server.json").read_text(encoding="utf-8"))[
        "listeners"
    ]["search-encoder"]

    assert read_listener_address() == (declared["hostname"], declared["port"])
    assert declared["hostname"] in ("127.0.0.1", "::1")


@pytest.mark.parametrize("hostname", ["0.0.0.0", "localhost", "example.com", "192.168.1.5"])
def test_a_listener_address_that_is_not_loopback_is_refused(tmp_path: Path, hostname: str) -> None:
    config = {"listeners": {"search-encoder": {"hostname": hostname, "port": 8798}}}
    (tmp_path / "hono-server.json").write_text(json.dumps(config), encoding="utf-8")

    with pytest.raises(ValueError, match="loopback"):
        read_listener_address(tmp_path)


def test_no_environment_value_redirects_the_client(monkeypatch: pytest.MonkeyPatch) -> None:
    ask_search_encoder.use_test_listener(None)
    for name in ("IDHAZH_SEARCH_ENCODER_ORIGIN", "IDHAZH_SEARCH_ENCODER_ADDRESS"):
        monkeypatch.setenv(name, "http://127.0.0.1:1")

    assert SearchEncoderClient(max_tokens=CAP)._address() == read_listener_address()


@pytest.mark.parametrize(
    "origin",
    [
        "http://127.0.0.2:8798",
        "http://localhost:8798",
        "https://127.0.0.1:8798",
        "http://127.0.0.1",
        "nonsense",
    ],
)
def test_not_even_the_test_seam_can_send_text_past_loopback(
    real_search_encoder: SearchEncoderServer, origin: str
) -> None:
    ask_search_encoder.use_test_listener(lambda: origin)

    with pytest.raises(SearchEncoderError, match=r"loopback|valid address") as raised:
        SearchEncoderClient(max_tokens=CAP).encode([PLANTED])

    assert PLANTED not in str(raised.value)
