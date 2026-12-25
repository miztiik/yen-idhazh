"""Which single address do two spellings of one article share?

The labelling tools key a page by this address, so a changed rule here changes
which pages count as the same one.
"""

from __future__ import annotations

import re
from typing import Final
from urllib.parse import parse_qsl, urlsplit, urlunsplit

from idhazh.url_transport import encode_url_for_transport

# Campaign and click identifiers. They differ per referrer for the same article,
# so leaving them in means the same story arrives as several distinct stories.
_TRACKING_PREFIXES: Final = ("utm_",)
_TRACKING_KEYS: Final[frozenset[str]] = frozenset(
    {
        "cmpid",
        "fbclid",
        "gclid",
        "igshid",
        "mc_cid",
        "mc_eid",
        "mkt_tok",
        "msclkid",
        "ref",
        "referrer",
        "s",
        "src",
    }
)
_DEFAULT_PORTS: Final[dict[str, str]] = {"http": "80", "https": "443"}
_WWW = re.compile(r"^www\.")


def canonicalise(url: str) -> str:
    """One address per story, so deduplication is arithmetic rather than luck.

    Lowercases the scheme and host, drops the default port and a leading `www.`,
    strips campaign identifiers and the fragment, sorts what remains of the
    query, removes a trailing slash from a non-root path, and serializes the
    address as an ASCII URI.
    """
    parts = urlsplit(encode_url_for_transport(url))
    scheme = parts.scheme.lower()
    host = _WWW.sub("", parts.hostname or "")
    if parts.port and str(parts.port) != _DEFAULT_PORTS.get(scheme):
        host = f"{host}:{parts.port}"

    path = parts.path.rstrip("/") or "/"
    kept = sorted(
        (key, value)
        for key, value in parse_qsl(parts.query, keep_blank_values=True)
        if key.lower() not in _TRACKING_KEYS and not key.lower().startswith(_TRACKING_PREFIXES)
    )
    query = "&".join(f"{key}={value}" for key, value in kept)
    return encode_url_for_transport(urlunsplit((scheme, host, path, query, "")))
