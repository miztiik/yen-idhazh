"""Prove test settings follow any valid pointer while protocol inputs stay explicit."""

from __future__ import annotations

import dataclasses
import json
from pathlib import Path
from urllib.request import Request, urlopen

import pytest
from contracts._fixtures import copy_config, entry_with
from support.models import a_markers, a_sampling, a_server, active_model_file
from support.paths import CONFIG_DIR, FIXTURES_DIR, read_text
from support.prompts import summary_payload
from support.server import RecordedEndpoint, render_chat_request, render_template_response

from idhazh import config
from idhazh.contracts.article import Article
from idhazh.llm.server import (
    PROBE_FOLLOW_UP,
    PROBE_REPLY,
    PROBE_SYSTEM,
    PROBE_USER,
    ProbeRefusedError,
    derive_turn_markers,
    turn_markers_digest,
)
from utilities import measure_probability_mode, prove_the_entry

pytestmark = pytest.mark.contract


def select_model(root: Path) -> Path:
    """Write a valid model under a filename with no fixture entry."""
    pointer = copy_config(
        root,
        models=entry_with(
            id="a-model-without-a-recording",
            thinking_close=None,
            thinking_kwarg="reasoning",
        ),
    )
    config_dir = root / "config"
    name = "models/a-new-model.json"
    (config_dir / pointer).rename(config_dir / name)
    app_path = config_dir / "idhazh.json"
    app = json.loads(read_text(app_path))
    app["models_file"] = name
    app_path.write_text(json.dumps(app), encoding="utf-8", newline="\n")
    settings = config.load(config_dir)
    for named in settings.app.prompt_files.model_dump().values():
        target = config_dir / named
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((CONFIG_DIR / named).read_bytes())
    return config_dir


def test_active_helpers_accept_a_new_filename_without_a_recording(
    tmp_path: Path, article_ok: Article
) -> None:
    config_dir = select_model(tmp_path)
    settings = config.load(config_dir)

    assert active_model_file(config_dir) == settings.app.models_file
    assert a_server(config_dir) == settings.models.summarizer.server
    assert a_sampling(config_dir) == settings.models.summarizer.sampling
    payload = summary_payload(article_ok, config_dir=config_dir)
    assert payload["model"] == settings.models.summarizer.id
    assert render_chat_request(payload).endswith(a_markers().reply_opening)


def test_helpers_reread_settings_and_do_not_share_mutable_copies(tmp_path: Path) -> None:
    config_dir = select_model(tmp_path)
    selected = config.load(config_dir).models.summarizer
    expected_server = selected.server.copy()
    expected_sampling = selected.sampling.copy()
    server = a_server(config_dir, **{"--ctx-size": 12345})
    sampling = a_sampling(config_dir, temperature=0.75)
    assert server["--ctx-size"] == 12345
    assert sampling["temperature"] == 0.75
    server.clear()
    sampling.clear()
    assert a_server(config_dir) == expected_server
    assert a_sampling(config_dir) == expected_sampling

    model_path = config_dir / active_model_file(config_dir)
    raw = json.loads(read_text(model_path))
    raw["summarizer"]["sampling"]["temperature"] = 0.5
    model_path.write_text(json.dumps(raw), encoding="utf-8", newline="\n")
    assert a_sampling(config_dir)["temperature"] == 0.5


@pytest.mark.parametrize("rendering", ["plain", "thinking", "history"])
def test_template_response_uses_explicit_turns(rendering: str) -> None:
    markers = a_markers(thinking_close="</think>", thinking_kwarg="reasoning")
    body: dict[str, object] = {
        "messages": [
            {"role": "system", "content": PROBE_SYSTEM},
            {"role": "user", "content": PROBE_USER},
        ],
    }
    expected = markers.turn("system", PROBE_SYSTEM) + markers.turn("user", PROBE_USER)
    expected += markers.reply_opening
    if rendering == "thinking":
        body["chat_template_kwargs"] = {"reasoning": True}
        expected = markers.conversation(system=PROBE_SYSTEM, user=PROBE_USER)
        expected += markers.reply_opening_thinking
    if rendering == "history":
        body["messages"] = [
            {"role": "user", "content": PROBE_USER},
            {"role": "assistant", "content": PROBE_REPLY},
            {"role": "user", "content": PROBE_FOLLOW_UP},
        ]
        expected = (
            markers.turn("user", PROBE_USER)
            + markers.turn("assistant", PROBE_REPLY)
            + markers.turn("user", PROBE_FOLLOW_UP)
            + markers.reply_opening
        )
    assert json.loads(render_template_response(body, markers=markers))["prompt"] == expected


def test_local_endpoint_derives_explicit_markers_and_keeps_reply_order(tmp_path: Path) -> None:
    config_dir = select_model(tmp_path)
    entry = config.load(config_dir).models.summarizer
    markers = a_markers(thinking_kwarg=entry.thinking_kwarg)
    messages = {"messages": [{"role": "user", "content": "Answer once."}]}
    replies = tuple(
        (FIXTURES_DIR / "completions" / "rendered" / name).read_bytes()
        for name in ("thinking-span-one.json", "thinking-span-two.json")
    )
    with RecordedEndpoint(200, *replies, markers=markers) as endpoint:
        derived = derive_turn_markers(endpoint.base_url, entry=entry, timeout=5)
        assert turn_markers_digest(derived) == turn_markers_digest(markers)
        assert endpoint.served == 0
        for expected in (*replies, replies[0]):
            request = Request(
                endpoint.endpoint,
                data=json.dumps(messages).encode(),
                headers={"Content-Type": "application/json"},
            )
            with urlopen(request, timeout=5) as response:
                assert response.read() == expected
        assert endpoint.served == 3
        assert endpoint.sent == [messages] * 3


@pytest.mark.parametrize("runtime_bound", [True, False])
def test_runtime_startup_checks_only_the_shared_reply(tmp_path: Path, runtime_bound: bool) -> None:
    copy_config(tmp_path)
    config_root = tmp_path / "config"
    pointer_path = config_root / "idhazh.json"
    pointer = json.loads(read_text(pointer_path))
    reply = (
        json.dumps({"content": json.dumps({"title": "probe"})}).encode()
        if runtime_bound
        else (FIXTURES_DIR / "completions" / "ok.json").read_bytes()
    )
    with RecordedEndpoint(200, reply) as server:
        pointer["model_server"]["base_url"] = server.base_url
        pointer_path.write_text(json.dumps(pointer), encoding="utf-8")
        args = ["--config-root", str(config_root), "--scope", "runtime"]
        if runtime_bound:
            assert prove_the_entry.main(args) == 0
        else:
            with pytest.raises(ProbeRefusedError, match="decoder is not held"):
                prove_the_entry.main(args)
    assert server.paths == ["/v1/chat/completions"]


@pytest.mark.parametrize("chat_bound", [True, False])
def test_digest_startup_reuses_the_live_template_and_still_checks_chat(
    chat_bound: bool,
) -> None:
    settings = config.load(CONFIG_DIR)
    markers = a_markers(thinking_close="</think>", thinking_kwarg="reasoning")
    entry = settings.models.summarizer.model_copy(update={
        "thinking_close": markers.thinking_close,
        "thinking_kwarg": markers.thinking_kwarg,
    })
    settings = dataclasses.replace(
        settings, models=settings.models.model_copy(update={"summarizer": entry}),
    )
    runtime = json.dumps({"content": json.dumps({"title": "probe"})}).encode()
    chart = json.dumps({"content": json.dumps({"visual": "probe"})}).encode()
    chat = json.dumps({"choices": [{
        "finish_reason": "stop",
        "message": {"content": json.dumps({"title": "probe"}) if chat_bound else "unbound"},
    }]}).encode()
    with RecordedEndpoint(200, runtime, chart, chat, markers=markers) as server:
        if chat_bound:
            prove_the_entry.prove_model_entry(settings, endpoint=server.endpoint, include_digest=True)
        else:
            with pytest.raises(ProbeRefusedError, match="not held to the schema"):
                prove_the_entry.prove_model_entry(
                    settings, endpoint=server.endpoint, include_digest=True
                )

    assert server.template_renders == 3  # Plain, reasoning, and history, once for all probes.
    assert server.paths == ["/v1/chat/completions"] * 3
    assert all("prompt" not in body and "json_schema" not in body for body in server.sent)
    assert server.sent[1]["response_format"]["json_schema"]["schema"]["required"] == ["visual"]
    constraint = server.sent[2]["response_format"]["json_schema"]
    assert constraint["strict"] is True
    assert constraint["schema"]["required"] == ["title"]
    assert server.sent[2]["reasoning_budget_tokens"] == 0


@pytest.mark.parametrize("constrained", [True, False])
@pytest.mark.parametrize("thinking", [True, False])
def test_probability_instrument_requests_chat_logprobs_and_reads_both_reply_envelopes(
    constrained: bool, thinking: bool,
) -> None:
    body = measure_probability_mode._body(
        model_id="test-model", markers=a_markers(thinking_close="</think>" if thinking else None),
        alternatives=25,
        post_sampling=False, constrained=constrained,
    )
    assert [turn["role"] for turn in body["messages"]] == ["system", "user"]
    assert body["logprobs"] is True and body["top_logprobs"] == 25
    assert body["max_tokens"] == 4 and body["post_sampling_probs"] is False
    assert not {"prompt", "n_predict", "n_probs"} & body.keys()
    if constrained and thinking:
        assert "grammar" not in body
        assert body["response_format"]["json_schema"]["schema"]["enum"] == ["YES", "NO", "UNCLEAR"]
    elif constrained:
        assert body["grammar"] == 'root ::= "YES" | "NO" | "UNCLEAR"'
        assert "response_format" not in body
    else:
        assert not {"grammar", "response_format"} & body.keys()
    alternatives = [{"token": "YES", "logprob": 0.0}]
    positions = [{"top_logprobs": alternatives}]
    native = {"content": "YES", "completion_probabilities": positions}
    chat = {"choices": [{
        "message": {"content": "YES"},
        "logprobs": {"content": positions},
    }]}
    reading = measure_probability_mode._reading(chat)
    assert reading == measure_probability_mode._reading(native)
    assert reading["content"] == "YES" and reading["mass"] == 1.0
    assert reading["returned"] == 1 and reading["illegal_in_window"] == []
