"""How does the independent Python label reader handle unavailable or invalid encoding?"""

from __future__ import annotations

import json
import logging

import pytest
from support.dropped_steps import PLANTED, assert_dropped_once_and_said_why
from support.paths import CONFIG_DIR, REPO_ROOT
from support.search_encoder_service import SearchEncoderServer

from idhazh import classification, config
from idhazh.ask_search_encoder import SEARCH_ENCODER_BINDING_VARIABLE


def test_a_text_the_real_encoder_skips_drops_the_comparison_for_the_next_article(
    real_search_encoder: SearchEncoderServer,
    caplog: pytest.LogCaptureFixture, capsys: pytest.CaptureFixture[str],
) -> None:
    settings = config.load(CONFIG_DIR)
    context = classification.load_context(
        config=settings.app.classification_encoding,
        repo_root=REPO_ROOT, config_dir=settings.config_dir,
        taxonomy=settings.taxonomy, watchlist=settings.watchlist,
    )
    assert context.encoder is not None
    sections, tags = classification.current_label_groups(context)
    limits = json.loads((CONFIG_DIR / "text-encoder" / "search-settings.json").read_bytes())
    oversized = PLANTED + "a" * limits["max_text_chars"]

    with caplog.at_level(logging.WARNING, logger="idhazh"):
        gathered = [
            classification.collect_label_evidence(
                item_id, "Reporting", body, context,
                sections=sections, tags=tags,
            )
            for item_id, body in (("first", oversized), ("second", sections.targets[0].text))
        ]

    assert [evidence["kind"] for evidence, _ in gathered] == ["phrases", "phrases"]
    assert_dropped_once_and_said_why(
        "article-tags", caplog, capsys.readouterr().err,
        error="SearchEncoderError", distributions=(),
    )


def test_a_wrong_committed_asset_digest_refuses_even_without_a_binding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)
    settings = config.load(CONFIG_DIR)
    encoding = settings.app.classification_encoding
    assert encoding is not None
    changed = encoding.model_copy(update={
        "model_digests": {**encoding.model_digests, encoding.model_file: "0" * 64},
    })
    with pytest.raises(ValueError, match=r"classification_encoding\.model_digests"):
        classification.load_context(
            config=changed, repo_root=REPO_ROOT, config_dir=settings.config_dir,
            taxonomy=settings.taxonomy, watchlist=settings.watchlist,
        )
