"""How is one summary read through the existing bounded native spaCy operation?"""

import asyncio
from dataclasses import dataclass
from typing import TYPE_CHECKING, Protocol

import httpx
from local_api_host.propagate_trace_context import OperationMetadata, write_trace_context
from pydantic import ValidationError

from cluster_stories.declare_representation_contracts import (
    RepresentationFailure,
    SentenceSettings,
)

if TYPE_CHECKING:
    from text_analysis.declare_api_contracts import RelationRecord, SentenceSpan


@dataclass(frozen=True, slots=True)
class SentenceEvidence:
    sentences: tuple["SentenceSpan", ...]
    relations: tuple["RelationRecord", ...] = ()


class SentenceReader(Protocol):
    def analyze(self, text: str, *, relations: bool, timeout_ms: float) -> SentenceEvidence: ...


class SpacySentenceReader:
    def __init__(
        self, settings: SentenceSettings, operation: OperationMetadata | None = None
    ) -> None:
        self.settings = settings
        self.operation = operation

    async def _analyze(self, text: str, *, relations: bool, timeout_ms: float) -> SentenceEvidence:
        from text_analysis.declare_api_contracts import (
            ANALYZE_TEXT_PATH,
            AnalysisResult,
            AnalyzeTextRequest,
            RelationsData,
            SentencesData,
        )

        features = ("sentences", "relations") if relations else ("sentences",)
        request = AnalyzeTextRequest.model_validate(
            {"text": text, "language": self.settings.analysis.language, "features": features}
        )
        try:
            async with (
                asyncio.timeout(timeout_ms / 1000),
                httpx.AsyncClient(
                    base_url=self.settings.analysis.base_url,
                    timeout=timeout_ms / 1000,
                    follow_redirects=False,
                    trust_env=False,
                    headers=(
                        write_trace_context(self.operation) if self.operation is not None else {}
                    ),
                ) as transport,
                transport.stream(
                    "POST",
                    ANALYZE_TEXT_PATH,
                    content=request.model_dump_json(exclude_none=True).encode(),
                    headers={"content-type": "application/json"},
                ) as response,
            ):
                if response.status_code != 200:
                    raise RepresentationFailure("ANALYSIS_FAILED")
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(body) + len(chunk) > self.settings.max_response_bytes:
                        raise RepresentationFailure("ANALYSIS_FAILED")
                    body.extend(chunk)
                result = AnalysisResult.model_validate_json(bytes(body))
        except (httpx.HTTPError, TimeoutError, ValidationError):
            raise RepresentationFailure("ANALYSIS_FAILED") from None
        if (
            result.status != "complete"
            or result.language != self.settings.analysis.language
            or tuple(one.feature for one in result.features) != features
        ):
            raise RepresentationFailure("ANALYSIS_FAILED")
        sentence_data = result.features[0].data
        relation_data = result.features[1].data if relations else None
        if not isinstance(sentence_data, SentencesData) or (
            relations and not isinstance(relation_data, RelationsData)
        ):
            raise RepresentationFailure("ANALYSIS_FAILED")
        return SentenceEvidence(
            sentences=sentence_data.sentences,
            relations=relation_data.relations if isinstance(relation_data, RelationsData) else (),
        )

    def analyze(self, text: str, *, relations: bool, timeout_ms: float) -> SentenceEvidence:
        try:
            return asyncio.run(self._analyze(text, relations=relations, timeout_ms=timeout_ms))
        except ImportError:
            raise RepresentationFailure("ANALYSIS_FAILED") from None
