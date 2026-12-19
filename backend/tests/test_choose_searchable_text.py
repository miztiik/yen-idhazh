"""Which text of an item is searched, and is an item in another alphabet left without a vector?

An item in a script the encoder's vocabulary does not carry gets no vector, rather than a confident
one that no query retrieves. The pure rules run in memory; the two assembly cases run the real
search encoder, because the encoder answers anything and the gate is the only thing that stops it.
"""

from __future__ import annotations

import pytest

from idhazh.ask_search_encoder import SearchEncoderClient
from idhazh.assemble import build_embeddings
from idhazh.choose_searchable_text import readable_share, text_for
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.pack_vectors import EMBEDDER_ID, to_base64

TAMIL_TITLE = "\u0b9a\u0bc2\u0bb0\u0bbf\u0baf \u0bae\u0bbf\u0ba9\u0bcd \u0ba4\u0bbf\u0bb1\u0ba9\u0bcd"
TAMIL_SUMMARY = (
    "\u0b87\u0ba8\u0bcd\u0ba4\u0bbf\u0baf\u0bbe \u0b87\u0ba8\u0bcd\u0ba4 "
    "\u0b86\u0ba3\u0bcd\u0b9f\u0bbf\u0bb2\u0bcd \u0bae\u0bbf\u0b95\u0baa\u0bcd\u0baa\u0bc6\u0bb0\u0bbf\u0baf "
    "\u0b85\u0bb3\u0bb5\u0bbf\u0bb2\u0bcd \u0b9a\u0bc2\u0bb0\u0bbf\u0baf \u0bae\u0bbf\u0ba9\u0bcd "
    "\u0ba4\u0bbf\u0bb1\u0ba9\u0bc8\u0b9a\u0bcd \u0b9a\u0bc7\u0bb0\u0bcd\u0ba4\u0bcd\u0ba4\u0ba4\u0bc1."
)


class TestWhichTextIsSearched:
    def test_text_for_carries_the_title_and_the_summary(self, digest_day_ok: DigestDay) -> None:
        item = digest_day_ok.items[0]
        rendered = text_for(item)
        assert item.title in rendered
        assert item.summary in rendered


class TestWhatTheEncoderCannotRead:
    """An item in another alphabet gets no vector, rather than an unretrievable one."""

    def test_english_is_fully_readable(self) -> None:
        assert readable_share("India added 15,400 megawatts of solar capacity.") == 1.0

    def test_a_headline_of_numbers_alone_is_readable(self) -> None:
        """No alphabet, nothing to be illiterate in. The tokenizer reads digits."""
        assert readable_share("15,400 (2026) - 99.9%") == 1.0

    def test_punctuation_only_placeholder_is_not_readable(self) -> None:
        assert readable_share("...") == 0.0
        assert readable_share(".... ...") == 0.0

    def test_another_script_is_not_readable(self) -> None:
        assert readable_share("\u0b87\u0ba8\u0bcd\u0ba4\u0bbf\u0baf \u0bae\u0bbf\u0ba9\u0bcd") == 0.0

    def test_a_mostly_english_item_stays_readable(self) -> None:
        """One foreign name in an English summary must not cost it its vector."""
        share = readable_share(
            "The plant is live, said Reliance chair \u0bae\u0bc1\u0b95\u0bc7\u0bb7\u0bcd, on Monday."
        )
        assert share > 0.8

    @pytest.mark.usefixtures("real_search_encoder")
    def test_the_oracle_an_unreadable_item_carries_no_vector(
        self, digest_day_ok: DigestDay
    ) -> None:
        """The encoder answers anything, confidently. That is the whole problem.

        Left alone it returns a well-formed unit vector for text whose letters
        it never learned - one that says where `[UNK]` and a run of single
        characters sit in the embedding space, not what the story was. No query
        a reader types retrieves it, and nothing about the payload says so.
        """
        readable, unreadable = digest_day_ok.items[0], digest_day_ok.items[1]
        unreadable = unreadable.model_copy(
            update={"title": TAMIL_TITLE, "summary": TAMIL_SUMMARY}
        )

        assist = AssistConfig()
        encoder = SearchEncoderClient(max_tokens=assist.max_tokens)
        block = build_embeddings([readable, unreadable], encoder, assist)

        assert block is not None
        (answer,) = encoder.encode([text_for(readable)])
        assert block.vectors == {readable.item_id: to_base64(answer)}

    @pytest.mark.usefixtures("real_search_encoder")
    def test_the_configured_share_decides_whether_an_item_earns_a_vector(
        self, digest_day_ok: DigestDay
    ) -> None:
        """The knob has to reach the gate that stops the encoder, or it is decoration."""
        item = digest_day_ok.items[0].model_copy(
            update={"title": TAMIL_TITLE, "summary": TAMIL_SUMMARY}
        )

        strict, lenient = AssistConfig(), AssistConfig(min_readable_letter_share=0.0)
        refused = build_embeddings(
            [item], SearchEncoderClient(max_tokens=strict.max_tokens), strict
        )
        allowed = build_embeddings(
            [item], SearchEncoderClient(max_tokens=lenient.max_tokens), lenient
        )

        assert refused is not None and allowed is not None
        assert refused.vectors == {}
        assert set(allowed.vectors) == {item.item_id}

    @pytest.mark.usefixtures("real_search_encoder")
    def test_an_unreadable_day_publishes_with_an_empty_block(
        self, digest_day_ok: DigestDay
    ) -> None:
        """Degrade, do not fail. A day nobody can search still reaches a reader."""
        only = digest_day_ok.items[0].model_copy(
            update={
                "title": "\u0b9a\u0bc2\u0bb0\u0bbf\u0baf \u0bae\u0bbf\u0ba9\u0bcd",
                "summary": "\u0b87\u0ba8\u0bcd\u0ba4\u0bbf\u0baf\u0bbe \u0b9a\u0bc7\u0bb0\u0bcd\u0ba4\u0bcd\u0ba4\u0ba4\u0bc1.",
            }
        )

        assist = AssistConfig()
        block = build_embeddings([only], SearchEncoderClient(max_tokens=assist.max_tokens), assist)

        assert block is not None
        assert block.vectors == {}
        assert block.model_id == EMBEDDER_ID
