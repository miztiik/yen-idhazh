"""Isolate backend pytest runs and provide shared contract fixtures."""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from support.paths import CONTRACT_FIXTURES_DIR, read_text
from support.search_encoder_service import SearchEncoderServer

from idhazh import ask_search_encoder
from idhazh.contracts.digest_day import DigestDay


@pytest.fixture
def tmp_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Use short names to leave room for nested Windows fixture paths."""
    return tmp_path_factory.mktemp("t")


@pytest.fixture(scope="session")
def search_encoder_server() -> Iterator[SearchEncoderServer]:
    """One real search-encoder listener per pytest worker, started by the first test that asks for it."""
    server = SearchEncoderServer()
    try:
        yield server
    finally:
        server.stop()


@pytest.fixture
def real_search_encoder(
    search_encoder_server: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> Iterator[SearchEncoderServer]:
    """Hand the test the binding a wrapped command would carry, for this worker's listener.

    Not automatic: most tests never encode, and the process loads a model when it starts.
    """
    ask_search_encoder.use_test_listener(search_encoder_server.origin)
    monkeypatch.setenv(
        ask_search_encoder.SEARCH_ENCODER_BINDING_VARIABLE,
        json.dumps(search_encoder_server.binding()),
    )
    try:
        yield search_encoder_server
    finally:
        ask_search_encoder.use_test_listener(None)


@pytest.fixture
def digest_day_ok() -> DigestDay:
    path = CONTRACT_FIXTURES_DIR / "digest-day" / "two-runs.json"
    return DigestDay.from_json(read_text(path))
