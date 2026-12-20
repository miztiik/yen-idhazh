"""Which text may independent search evaluation send to the encoder?"""

from __future__ import annotations

from idhazh.choose_searchable_text import readable_share, text_for
from idhazh.contracts.digest_day import DigestDay


class TestWhichTextIsSearched:
    def test_text_for_carries_the_title_and_the_summary(self, digest_day_ok: DigestDay) -> None:
        item = digest_day_ok.items[0]
        rendered = text_for(item)
        assert item.title in rendered
        assert item.summary in rendered


class TestWhatTheEncoderCannotRead:
    def test_english_is_fully_readable(self) -> None:
        assert readable_share("India added 15,400 megawatts of solar capacity.") == 1.0

    def test_a_headline_of_numbers_alone_is_readable(self) -> None:
        assert readable_share("15,400 (2026) - 99.9%") == 1.0

    def test_punctuation_only_placeholder_is_not_readable(self) -> None:
        assert readable_share("...") == 0.0
        assert readable_share(".... ...") == 0.0

    def test_another_script_is_not_readable(self) -> None:
        assert readable_share("\u0b87\u0ba8\u0bcd\u0ba4\u0bbf\u0baf \u0bae\u0bbf\u0ba9\u0bcd") == 0.0

    def test_a_mostly_english_item_stays_readable(self) -> None:
        share = readable_share(
            "The plant is live, said Reliance chair \u0bae\u0bc1\u0b95\u0bc7\u0bb7\u0bcd, on Monday."
        )
        assert share > 0.8
