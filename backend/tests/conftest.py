"""Isolate backend pytest runs and provide shared contract fixtures."""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from pathlib import Path

import origin_template
import pytest
from support.paths import CONTRACT_FIXTURES_DIR, REPO_ROOT, read_text
from support.search_encoder_service import SearchEncoderServer
from support.source_text_service import SourceTextServer

from idhazh import ask_search_encoder, source_text_client
from idhazh.contracts.article import Article
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.summary import Summary
from idhazh.stages import common


@pytest.fixture(scope="session", autouse=True)
def fixture_git_ceiling() -> Iterator[None]:
    """Keep generated Git fixtures from finding the checkout above them."""
    previous = os.environ.get("GIT_CEILING_DIRECTORIES")
    os.environ["GIT_CEILING_DIRECTORIES"] = os.pathsep.join(
        filter(None, [previous, str(REPO_ROOT)])
    )
    try:
        yield
    finally:
        if previous is None:
            os.environ.pop("GIT_CEILING_DIRECTORIES", None)
        else:
            os.environ["GIT_CEILING_DIRECTORIES"] = previous


@pytest.fixture
def tmp_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Use short names to leave room for nested Windows fixture paths."""
    return tmp_path_factory.mktemp("t")


@pytest.fixture(scope="session", autouse=True)
def _discard_origin_templates() -> Iterator[None]:
    yield
    origin_template.discard()


@pytest.fixture(autouse=True)
def isolate_committed_state(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Redirect stage traces even when a test only overrides its output directory."""
    monkeypatch.setattr(common, "STATE_ROOT", tmp_path / "state")


@pytest.fixture(autouse=True)
def isolate_run_attempt(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep the hosting CI attempt out of tests unless they select another."""
    monkeypatch.setenv("GITHUB_RUN_ATTEMPT", "1")


@pytest.fixture(scope="session")
def source_text_server() -> Iterator[SourceTextServer]:
    """One real source-text listener per pytest worker, started by the first test that cleans text."""
    server = SourceTextServer()
    try:
        yield server
    finally:
        server.stop()


@pytest.fixture(autouse=True)
def clean_text_through_the_real_listener(source_text_server: SourceTextServer) -> Iterator[None]:
    """Point every cleaning call at this worker's listener, and put the seam back afterwards."""
    source_text_client.use_test_listener(source_text_server.origin)
    try:
        yield
    finally:
        source_text_client.use_test_listener(None)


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
def article_ok() -> Article:
    return Article.from_json(read_text(CONTRACT_FIXTURES_DIR / "article" / "ok.json"))


@pytest.fixture
def summary_ok() -> Summary:
    return Summary.from_json(read_text(CONTRACT_FIXTURES_DIR / "summary" / "ok.json"))


@pytest.fixture
def digest_day_ok() -> DigestDay:
    path = CONTRACT_FIXTURES_DIR / "digest-day" / "two-runs.json"
    return DigestDay.from_json(read_text(path))
