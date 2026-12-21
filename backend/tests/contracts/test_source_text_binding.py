"""Do the few constants Python copies from the TypeScript cleaner match what its listener declares?"""

from __future__ import annotations

import http.client
import json
import re
from typing import Any
from urllib.parse import urlsplit

import pytest
from support.source_text import FENCE_CLOSE, FENCE_OPEN
from support.source_text_service import SourceTextServer

from idhazh.contracts.source_text_limits import SourceTextLimits
from idhazh.sanitize import BLOB_PLACEHOLDER, LINK_PLACEHOLDER, sanitizer_version
from idhazh.source_text_client import (
    CHECK_TURN_MARKER_PATH,
    CLEAN_SOURCE_TEXT_PATH,
    FENCE_SOURCE_TEXT_PATH,
    GET_SOURCE_TEXT_DECLARATION_PATH,
    SOURCE_TEXT_HTTP_VERSION,
    read_source_text_limits,
)

pytestmark = pytest.mark.contract


def _call(origin: str, method: str, path: str, body: dict[str, str] | None = None) -> Any:
    parsed = urlsplit(origin)
    assert parsed.hostname is not None and parsed.port is not None
    connection = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=10)
    try:
        connection.request(
            method,
            path,
            body=None if body is None else json.dumps(body),
            headers={"Content-Type": "application/json"},
        )
        with connection.getresponse() as response:
            assert response.status == 200, f"{method} {path} answered HTTP {response.status}"
            return json.loads(response.read())
    finally:
        connection.close()


@pytest.fixture(scope="module")
def declared(source_text_server: SourceTextServer) -> dict[str, Any]:
    answer: dict[str, Any] = _call(
        source_text_server.origin(), "GET", GET_SOURCE_TEXT_DECLARATION_PATH
    )
    return answer


def test_the_placeholders_and_fence_python_names_are_the_ones_the_cleaner_declares(
    declared: dict[str, Any],
) -> None:
    assert LINK_PLACEHOLDER == declared["link_placeholder"]
    assert BLOB_PLACEHOLDER == declared["blob_placeholder"]
    assert FENCE_OPEN == declared["fence_open"]
    assert FENCE_CLOSE == declared["fence_close"]


def test_the_limits_python_reads_are_the_limits_the_listener_keeps(
    declared: dict[str, Any],
) -> None:
    assert set(SourceTextLimits.model_fields) == set(declared["limits"])
    assert read_source_text_limits().model_dump() == declared["limits"]


def test_every_route_python_names_is_served_at_the_version_python_names(
    source_text_server: SourceTextServer, declared: dict[str, Any]
) -> None:
    origin = source_text_server.origin()

    assert declared["version"] == SOURCE_TEXT_HTTP_VERSION
    assert _call(origin, "POST", CLEAN_SOURCE_TEXT_PATH, {"text": "x"}) == {"text": "x"}
    assert set(_call(origin, "POST", FENCE_SOURCE_TEXT_PATH, {"text": "x"})) == {"block"}
    assert set(_call(origin, "POST", CHECK_TURN_MARKER_PATH, {"marker": "x"})) == {"reason"}


def test_the_identity_python_records_is_the_one_the_listener_declares(
    declared: dict[str, Any],
) -> None:
    assert sanitizer_version() == declared["identity"]
    assert re.fullmatch(r"idhazh-sanitizer-[0-9]+-[0-9a-f]{16}", declared["identity"])
