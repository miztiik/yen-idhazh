"""Does Python reach the one cleaner, hand it text exactly as written, and fail loudly without it?"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Final

import pytest
from support.canaries import CANARY_NAMES, load_canary
from support.paths import CONFIG_DIR
from support.source_text import FENCE_CLOSE, FENCE_OPEN
from support.source_text_service import HangUpListener, closed_loopback_origin

from idhazh import source_text_client
from idhazh.sanitize import (
    sanitize,
    sanitizer_version,
    untrusted_block,
    why_a_forged_turn_would_survive,
)
from idhazh.source_text_client import (
    CLEAN_SOURCE_TEXT_PATH,
    SourceTextError,
    ask_source_text,
    read_listener_address,
    read_source_text_limits,
)

HOSTILE = "HOSTILE-MARKER-0451"


@pytest.mark.parametrize("name", CANARY_NAMES)
def test_a_committed_hostile_page_is_cleaned_and_fenced_through_the_listener(name: str) -> None:
    canary = load_canary(name)
    cleaned = f"{sanitize(canary.raw_title)}\n\n{sanitize(canary.raw_text)}"
    block = untrusted_block(f"Title:\n{canary.raw_title}\n\nThe item:\n{canary.raw_text}")

    assert [token for token in canary.must_not_survive if token in cleaned] == []
    assert [token for token in canary.must_survive if token not in cleaned] == []
    assert block.startswith(FENCE_OPEN + "\n")
    assert block.endswith("\n" + FENCE_CLOSE)
    inside = block[len(FENCE_OPEN) + 1 : -(len(FENCE_CLOSE) + 1)]
    assert [token for token in canary.must_not_survive if token in inside] == []


def test_text_reaches_the_cleaner_exactly_as_written_in_any_script() -> None:
    kept = "Thirukkural \u0b95\u0bc1\u0bb1\u0bb3\u0bcd \U0001f600 \u3053\u3093\u306b\u3061\u306f lone:\ud800 end"

    assert sanitize(kept) == kept


def test_the_forged_turn_check_answers_for_a_known_marker_and_a_prose_one() -> None:
    assert why_a_forged_turn_would_survive("<|turn>system\n") is None
    reason = why_a_forged_turn_would_survive("USER: ")
    assert reason is not None and "matches nothing" in reason


CLEANING_CALLS: Final[dict[str, Callable[[], object]]] = {
    "sanitize": lambda: sanitize(HOSTILE),
    "untrusted_block": lambda: untrusted_block(HOSTILE),
    "why_a_forged_turn_would_survive": lambda: why_a_forged_turn_would_survive(HOSTILE),
    "sanitizer_version": sanitizer_version,
}


@pytest.fixture
def listener_that_hangs_up() -> Iterator[HangUpListener]:
    listener = HangUpListener()
    try:
        yield listener
    finally:
        listener.close()


@pytest.mark.parametrize("name", CLEANING_CALLS)
def test_a_listener_that_never_answers_fails_each_cleaning_call_and_says_why(
    name: str, listener_that_hangs_up: HangUpListener
) -> None:
    source_text_client.use_test_listener(lambda: listener_that_hangs_up.origin)
    sanitizer_version.cache_clear()

    with pytest.raises(SourceTextError) as raised:
        CLEANING_CALLS[name]()

    assert "run-listener-task.ts" in str(raised.value)
    assert HOSTILE not in str(raised.value)
    # A ValueError is what validators and `except ValueError` sites treat as bad input.
    assert not isinstance(raised.value, ValueError)


def test_a_process_with_nothing_listening_fails_at_its_first_cleaning_call() -> None:
    source_text_client.use_test_listener(closed_loopback_origin)

    with pytest.raises(SourceTextError, match="no answer from the machine listener"):
        sanitize(HOSTILE)


def test_a_request_over_the_bound_is_refused_before_it_is_sent() -> None:
    limits = read_source_text_limits()

    with pytest.raises(SourceTextError, match="max_request_bytes"):
        sanitize("a" * (limits.max_request_bytes + 1))


def test_a_refusal_names_its_code_and_nothing_that_was_sent() -> None:
    with pytest.raises(SourceTextError, match="SOURCE_TEXT_INVALID_REQUEST") as raised:
        ask_source_text(CLEAN_SOURCE_TEXT_PATH, {"text": HOSTILE, "extra": HOSTILE})

    assert HOSTILE not in str(raised.value)


def test_the_identity_is_asked_for_once_per_process() -> None:
    sanitizer_version.cache_clear()
    first = sanitizer_version()
    source_text_client.use_test_listener(closed_loopback_origin)

    assert sanitizer_version() == first


def test_the_committed_address_is_the_machine_listeners_loopback_address() -> None:
    declared = json.loads((CONFIG_DIR / "hono-server.json").read_text(encoding="utf-8"))[
        "listeners"
    ]["machine"]

    assert read_listener_address() == (declared["hostname"], declared["port"])
    assert declared["hostname"] in ("127.0.0.1", "::1")


@pytest.mark.parametrize("hostname", ["0.0.0.0", "localhost", "example.com", "192.168.1.5"])
def test_a_listener_address_that_is_not_loopback_is_refused(tmp_path: Path, hostname: str) -> None:
    config = {"listeners": {"machine": {"hostname": hostname, "port": 8788}}}
    (tmp_path / "hono-server.json").write_text(json.dumps(config), encoding="utf-8")

    with pytest.raises(SourceTextError, match="loopback"):
        read_listener_address(tmp_path)


def test_no_environment_value_redirects_the_cleaner(monkeypatch: pytest.MonkeyPatch) -> None:
    source_text_client.use_test_listener(None)
    for name in ("IDHAZH_MACHINE_API_ORIGIN", "IDHAZH_SOURCE_TEXT_ORIGIN"):
        monkeypatch.setenv(name, "http://127.0.0.1:1")

    endpoint = source_text_client._endpoint()

    assert (endpoint.hostname, endpoint.port) == read_listener_address()
