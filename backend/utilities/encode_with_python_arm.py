"""What does Python's own in-process encoder make of a text?

This is the arm Row #17 of the plan retires, and it is kept whole in this file so the retirement is
a deletion: nothing else in the instrument imports `idhazh.embed`, onnxruntime or tokenizers. The
production encoder is used unchanged, so a vector here is the vector a published day was written
with. The one addition is `python_encoder_at_level`, which builds the same session with the graph
optimisation level named, because the service's basic level is measured against Python's.
"""

from __future__ import annotations

from importlib import metadata
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

from idhazh import embed
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.declare_encoder_protocol import Encoder

if TYPE_CHECKING:
    from tokenizers import CompiledTokenizer

#: The levels the instrument compares. `all` is the engine's default and what production runs.
_LEVELS: Final = {"all": "ORT_ENABLE_ALL", "basic": "ORT_ENABLE_BASIC"}


def python_encoder(root: Path, assist: AssistConfig, cap: int) -> Encoder:
    """The production encoder, read to `cap` tokens, loaded when the first text arrives."""
    capped = assist.model_copy(update={"max_tokens": cap})
    return embed.EncoderOnFirstUse(embed.Embedder(root, capped))


class _EncoderAtLevel:
    """The production session and arithmetic with one setting changed: the graph level."""

    def __init__(self, root: Path, cap: int, level: str) -> None:
        if level not in _LEVELS:
            raise ValueError(f"the graph level must be one of {sorted(_LEVELS)}, not {level!r}")
        self._root, self._cap, self._level = root, cap, level
        self._loaded: tuple[Any, CompiledTokenizer] | None = None

    def _load(self) -> tuple[Any, CompiledTokenizer]:
        if self._loaded is None:
            import onnxruntime

            options = embed.session_options()
            options.graph_optimization_level = getattr(
                onnxruntime.GraphOptimizationLevel, _LEVELS[self._level]
            )
            session = onnxruntime.InferenceSession(
                str(self._root / embed.ONNX_RELPATH), options, providers=["CPUExecutionProvider"]
            )
            self._loaded = (session, embed.build_tokenizer(self._root, max_tokens=self._cap))
        return self._loaded

    def encode(self, texts: list[str]) -> list[list[float]]:
        session, tokenizer = self._load()
        return embed.encode_texts(session, tokenizer, texts)


def python_encoder_at_level(root: Path, cap: int, level: str) -> Encoder:
    return _EncoderAtLevel(root, cap, level)


def python_token_ids(root: Path, texts: list[str], cap: int) -> list[list[int]]:
    """The ids the Python encoder reads, cut at `cap` as production cuts them."""
    tokenizer = embed.build_tokenizer(root, max_tokens=cap)
    return [list(tokenizer.encode(text).ids) for text in texts]


def python_untruncated_lengths(root: Path, texts: list[str]) -> list[int]:
    """How many tokens each text holds with nothing cut, both special tokens counted."""
    tokenizer = embed.build_tokenizer_file(root / embed.TOKENIZER_RELPATH, max_tokens=None)
    return [len(tokenizer.encode(text).ids) for text in texts]


def python_versions() -> dict[str, str]:
    return {name: metadata.version(name) for name in ("onnxruntime", "tokenizers", "numpy")}
