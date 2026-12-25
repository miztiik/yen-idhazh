"""One address per story, so two spellings of it are never two stories."""

from __future__ import annotations

import pytest

from idhazh.canonicalise_url import canonicalise


@pytest.mark.parametrize(
    "given",
    [
        "https://blog.example-lab.org/2026/08/model-release",
        "https://www.blog.example-lab.org/2026/08/model-release/",
        "https://blog.example-lab.org:443/2026/08/model-release#discussion",
        "HTTPS://Blog.Example-Lab.ORG/2026/08/model-release",
        "https://blog.example-lab.org/2026/08/model-release?utm_source=x&ref=y",
    ],
)
def test_the_same_story_canonicalises_to_one_address(given: str) -> None:
    assert canonicalise(given) == "https://blog.example-lab.org/2026/08/model-release"


def test_a_meaningful_query_survives_canonicalisation() -> None:
    """Stripping every parameter would merge two genuinely different pages."""
    assert canonicalise("https://x.example/a?id=7&utm_source=n") == "https://x.example/a?id=7"


def test_query_order_does_not_make_a_second_story() -> None:
    assert canonicalise("https://x.example/a?b=2&a=1") == canonicalise(
        "https://x.example/a?a=1&b=2"
    )


def test_a_root_path_keeps_its_slash() -> None:
    assert canonicalise("https://x.example/") == "https://x.example/"


def test_unicode_addresses_canonicalise_to_one_ascii_resource() -> None:
    raw = (
        "https://dw.com/en/xi-jinping-donald-trump-and-vladimir-putin-have-held-"
        "trilateral-talks-\u2015-but-what-did-they-achieve/a-79996668"
        "?maca=en-rss-en-world-4025-rdf"
    )
    encoded = raw.replace("\u2015", "%E2%80%95")
    assert canonicalise(raw) == encoded
    assert canonicalise(encoded) == encoded
    assert canonicalise(encoded.replace("%E2%80%95", "%e2%80%95")) == encoded


def test_unicode_hosts_and_query_values_are_serialized_for_transport() -> None:
    assert canonicalise(
        "https://m\u00fcnich.example/stra\u00dfe?topic=\u4e16\u754c"
    ) == (
        "https://xn--mnich-kva.example/stra%C3%9Fe?"
        "topic=%E4%B8%96%E7%95%8C"
    )
