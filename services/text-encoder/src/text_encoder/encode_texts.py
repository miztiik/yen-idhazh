"""Which positions fit actual tokenizer and request-work bounds without trimming?"""

import time

from text_encoder.declare_contracts import (
    EncodeTextsRequest,
    EncodeTextsResult,
    Settings,
    Skip,
    Vector,
    Work,
)
from text_encoder.load_model import NativeEncoder
from text_encoder.load_preset import identify_encoder


class EncodingFailure(Exception):
    """Retain actual forward cost without retaining model errors or text."""

    def __init__(self, work: Work) -> None:
        super().__init__("Encoder forward failed")
        self.work = work


def encode_texts(
    encoder: NativeEncoder, request: EncodeTextsRequest, settings: Settings
) -> EncodeTextsResult:
    started = time.monotonic()
    results: list[Vector | Skip] = []
    tokens_in = 0
    forwards = 0
    model_seconds = 0.0
    for text in request.texts:
        if not text.strip():
            results.append(Skip(code="EMPTY_TEXT", tokens_in=0))
            continue
        if len(text) > settings.max_text_chars:
            results.append(Skip(code="TEXT_TOO_LARGE", tokens_in=0))
            continue
        tokens = encoder.tokenize(text)
        count = sum(tokens["attention_mask"])
        if count > encoder.preset.max_tokens:
            results.append(Skip(code="TOKEN_LIMIT", tokens_in=count))
            continue
        if tokens_in + count > settings.max_work_tokens:
            results.append(Skip(code="WORK_LIMIT", tokens_in=count))
            continue
        inference_started = time.perf_counter()
        forwards += 1
        try:
            vector = encoder.forward(tokens)
        except Exception:
            raise EncodingFailure(
                Work(
                    tokens_in=tokens_in,
                    successful_texts=forwards - 1,
                    forwards=forwards,
                    model_seconds=model_seconds + time.perf_counter() - inference_started,
                    elapsed_ms=(time.monotonic() - started) * 1000,
                    skips=len(results) - (forwards - 1),
                )
            ) from None
        model_seconds += time.perf_counter() - inference_started
        tokens_in += count
        results.append(Vector(tokens_in=count, vector=tuple(float(value) for value in vector)))
    return EncodeTextsResult(
        encoder=identify_encoder(encoder.preset),
        results=tuple(results),
        work=Work(
            tokens_in=tokens_in,
            successful_texts=forwards,
            forwards=forwards,
            model_seconds=model_seconds,
            elapsed_ms=(time.monotonic() - started) * 1000,
            skips=len(results) - forwards,
        ),
    )
