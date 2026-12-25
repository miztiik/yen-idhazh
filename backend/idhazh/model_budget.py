"""Read configured context and reply limits for historical budget comparisons."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final

# These are the two llama.cpp names for the same context setting.
_CONTEXT_FLAGS: Final = ("--ctx-size", "-c")
# The historical Digest reply policy used this limit when sampling omitted max_tokens.
_DEFAULT_REPLY_TOKENS: Final = 8192


def _positive_limit(value: object, setting: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < 1:
        raise ValueError(f"{setting} must be a positive integer")
    return value


def context_tokens(server: Mapping[str, object]) -> int:
    configured = [flag for flag in _CONTEXT_FLAGS if flag in server]
    if len(configured) != 1:
        detail = "declares no" if not configured else "declares multiple spellings of"
        raise ValueError(f"server {detail} {_CONTEXT_FLAGS[0]}")
    return _positive_limit(server[configured[0]], _CONTEXT_FLAGS[0])


def reply_tokens(sampling: Mapping[str, object]) -> int:
    return _positive_limit(sampling.get("max_tokens", _DEFAULT_REPLY_TOKENS), "max_tokens")
