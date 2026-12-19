"""How does Python get search vectors from the job-local search encoder?

The model, the tokenizer and the arithmetic are TypeScript
(`services/text-encoder/src/serve-search-encoder-api.ts`). This module is Python's whole
side of that exchange: it takes the address from committed `config/hono-server.json`
(`listeners["search-encoder"]`), and the lease, the identity and the limits from the
binding that `services/text-encoder/src/run-search-encoder-task.ts` puts in the environment
for the command it runs. It sends bounded JSON requests over loopback and returns the unit
vectors, or raises `SearchEncoderError`.

An environment variable never redirects it (Guardrail #11): article text goes only where a
committed value sends it, and the binding carries a lease and no address. Nothing falls back
to another encoder: a run with no process fails at its first call and says why, which is the
failure an optional step (`run_optional_step`) is there to take.
"""

from __future__ import annotations

import http.client
import json
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any, Final
from urllib.parse import urlsplit

from pydantic import ValidationError

from idhazh.contracts.knobs.classification_encoding import ClassificationEncodingConfig
from idhazh.contracts.search_encoder_binding import (
    SEARCH_MIN_TOKENS,
    EncodedText,
    SearchAnswer,
    SearchBinding,
    SearchListener,
    SearchRefusal,
    SkippedText,
)
from idhazh.repo_paths import DEFAULT_CONFIG_DIR

#: Protocol names, pinned to `services/text-encoder/src/declare-search-contracts.ts` by
#: `test_search_encoder_binding.py`.
SEARCH_ENCODER_BINDING_VARIABLE: Final = "IDHAZH_SEARCH_ENCODER_BINDING"
SEARCH_ENCODER_LEASE_HEADER: Final = "x-idhazh-search-encoder-lease"
ENCODE_SEARCH_TEXTS_ROUTE: Final = "encode-search-texts"

HONO_SERVER_CONFIG: Final = "hono-server.json"
IDHAZH_CONFIG: Final = "idhazh.json"
_LISTENER_GROUP: Final = "search-encoder"
_LOOPBACK_HOSTS: Final = frozenset({"127.0.0.1", "::1"})
_WRAPPER: Final = "services/text-encoder/src/run-search-encoder-task.ts"


class SearchEncoderError(RuntimeError):
    """The search encoder gave no usable vectors. It never carries text that was sent to it.

    A `RuntimeError` and not a `ValueError` on purpose: callers that treat a `ValueError`
    as bad input would take a missing process for a bad article and carry on.
    """


#: Set only by the test suite, to a callable returning the origin of a listener it started
#: on an ephemeral loopback port. Production never sets it.
_test_origin: Callable[[], str] | None = None


def use_test_listener(origin: Callable[[], str] | None) -> None:
    global _test_origin
    _test_origin = origin


def _test_address(origin: str) -> tuple[str, int]:
    try:
        parsed = urlsplit(origin)
        hostname, port = parsed.hostname, parsed.port
    except ValueError as error:
        raise SearchEncoderError("the test listener origin is not a valid address") from error
    if parsed.scheme != "http" or hostname not in _LOOPBACK_HOSTS or port is None:
        raise SearchEncoderError("the test listener origin must be an http loopback host and port")
    return hostname, port


def read_listener_address(config_dir: Path = DEFAULT_CONFIG_DIR) -> tuple[str, int]:
    """The search encoder's loopback `(hostname, port)`, as committed config declares it."""
    try:
        raw: Any = json.loads((config_dir / HONO_SERVER_CONFIG).read_text(encoding="utf-8"))
        listener = SearchListener.model_validate(raw["listeners"][_LISTENER_GROUP])
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ValueError(
            f"{HONO_SERVER_CONFIG} does not declare a loopback listeners[{_LISTENER_GROUP!r}]"
        ) from error
    return listener.hostname, listener.port


def _read_committed_weights_sha256(config_dir: Path) -> str:
    try:
        raw: Any = json.loads((config_dir / IDHAZH_CONFIG).read_text(encoding="utf-8"))
        encoding = ClassificationEncodingConfig.model_validate(raw["classification_encoding"])
        return encoding.model_digests[encoding.model_file]
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ValueError(
            f"{IDHAZH_CONFIG} does not declare a valid classification_encoding"
        ) from error


def _read_binding(raw: str) -> SearchBinding:
    try:
        return SearchBinding.model_validate_json(raw)
    except ValidationError as error:
        # The lease is a secret, and a validation error can print the value it refused.
        fields = ", ".join(
            ".".join(str(part) for part in problem["loc"]) or "the document"
            for problem in error.errors(include_input=False, include_url=False)
        )
        raise ValueError(
            f"{SEARCH_ENCODER_BINDING_VARIABLE} is not a search encoder binding: {fields}"
        ) from None


def _refuse_a_binding_that_disagrees(
    binding: SearchBinding, *, committed_weights_sha256: str, max_tokens: int
) -> None:
    if binding.encoder.weights_sha256 != committed_weights_sha256:
        raise ValueError(
            "the search encoder read weights other than the committed model: its weights_sha256 "
            f"is not classification_encoding.model_digests in {IDHAZH_CONFIG}"
        )
    capacity = binding.limits.max_tokens
    if not SEARCH_MIN_TOKENS <= max_tokens <= capacity:
        raise ValueError(
            f"max_tokens {max_tokens} is outside the {SEARCH_MIN_TOKENS} to {capacity} "
            "tokens the search encoder can read"
        )


def _refusal_code(raw: bytes, status: int) -> str:
    """The code the process named, or the HTTP status when it named none."""
    try:
        return SearchRefusal.model_validate_json(raw).code
    except ValidationError:
        return f"HTTP {status}"


class SearchEncoderClient:
    """Unit vectors from the owned search process, through the `Encoder` protocol.

    Building one needs neither the network nor a binding, so a run that has no process
    gets its `SearchEncoderError` at the first nonempty `encode`, inside whatever optional
    step called it. A strict caller can require a binding before doing any work. Our own
    side is checked here instead, outside any such step, because a
    quiet drop would hide it: config we committed, a binding that is not the shape this
    code copies, weights that are not the committed ones, or a cap the model cannot read.
    Those raise `ValueError`.

    `max_tokens` is how far into a text the model reads: `assist.max_tokens` for search
    vectors and `classification_encoding.max_tokens` for article tags.
    """

    def __init__(self, *, max_tokens: int, config_dir: Path = DEFAULT_CONFIG_DIR) -> None:
        self._max_tokens = max_tokens
        self._committed_address = read_listener_address(config_dir)
        committed_weights_sha256 = _read_committed_weights_sha256(config_dir)
        raw = os.environ.get(SEARCH_ENCODER_BINDING_VARIABLE)
        self._binding = _read_binding(raw) if raw else None
        if self._binding is not None:
            _refuse_a_binding_that_disagrees(
                self._binding,
                committed_weights_sha256=committed_weights_sha256,
                max_tokens=max_tokens,
            )

    def require_binding(self) -> SearchBinding:
        """Refuse a strict command without a binding, even when there's no text to encode."""
        if self._binding is None:
            raise SearchEncoderError(f"the run has no owned search encoder; run it with {_WRAPPER}")
        return self._binding

    def encode(self, texts: list[str]) -> list[list[float]]:
        """One unit vector per text, in order; a batch past `max_texts` goes in several requests.

        Raises `SearchEncoderError` unless every text got a vector, so a caller can rely on
        the count.
        """
        if not texts:
            return []
        binding = self.require_binding()
        per_request = binding.limits.max_texts
        vectors: list[list[float]] = []
        for start in range(0, len(texts), per_request):
            batch = texts[start : start + per_request]
            for position, result in enumerate(self._ask(binding, batch), start):
                if isinstance(result, SkippedText):
                    raise SearchEncoderError(
                        f"the search encoder skipped text {position}: {result.code}"
                    )
                vectors.append(result.vector)
        return vectors

    def _address(self) -> tuple[str, int]:
        return self._committed_address if _test_origin is None else _test_address(_test_origin())

    def _ask(self, binding: SearchBinding, texts: list[str]) -> list[EncodedText | SkippedText]:
        limits = binding.limits
        body = json.dumps({"texts": texts, "max_tokens": self._max_tokens}).encode("ascii")
        hostname, port = self._address()
        connection = http.client.HTTPConnection(
            hostname, port, timeout=limits.request_timeout_ms / 1000
        )
        try:
            connection.request(
                "POST",
                f"/api/{binding.version}/{ENCODE_SEARCH_TEXTS_ROUTE}",
                body=body,
                headers={
                    "Content-Type": "application/json",
                    SEARCH_ENCODER_LEASE_HEADER: binding.lease,
                },
            )
            with connection.getresponse() as response:
                status = response.status
                raw = response.read(limits.max_response_bytes + 1)
        except (OSError, http.client.HTTPException) as error:
            raise SearchEncoderError(
                f"no answer from the search encoder ({type(error).__name__}); "
                f"run it with {_WRAPPER}"
            ) from error
        finally:
            connection.close()
        if len(raw) > limits.max_response_bytes:
            raise SearchEncoderError("the search encoder's answer exceeded max_response_bytes")
        if status != 200:
            code = _refusal_code(raw, status)
            raise SearchEncoderError(f"the search encoder refused the request: {code}")
        try:
            answer = SearchAnswer.model_validate_json(raw)
        except ValidationError:
            raise SearchEncoderError("the search encoder's answer was not a valid answer") from None
        if len(answer.results) != len(texts):
            raise SearchEncoderError(
                f"the search encoder answered {len(answer.results)} results for {len(texts)} texts"
            )
        return answer.results
