"""Embed the day's items on the runner, so a browser only ever embeds a query.

The corpus is fixed the moment a day publishes. Embedding it again in every
reader's browser is repeated work for an identical answer, and it forces the
encoder onto readers who never search.

One artifact, two runtimes. The runner and the browser load the **same** ONNX
file from `frontend/public/assist/models/`, so a vector committed by the
pipeline and a query embedded in the tab come from identical weights. The
alternative - torch on the runner, ONNX in the browser - has two sets of weights
that agree until one of them is updated.

The vectors are a rendering. They are regenerable from committed text at any
time, so they carry none of the retention promises that protect the ledger.

Regenerable only helps if a regeneration lands on the same bytes, so the
arithmetic is pinned rather than hoped for: one thread, sequential execution,
one sequence per forward pass, and no padding. A vector is then a function of
its own text and the weights - not of the host's core count, and not of which
items happened to share its batch.

This file is what runs the model. How a vector is stored as bytes lives in
`pack_vectors.py`, and which text of an item is embedded lives in
`choose_searchable_text.py`.
"""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

from idhazh.choose_searchable_text import is_readable
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.pack_vectors import EMBEDDER_ID

if TYPE_CHECKING:
    from tokenizers import CompiledTokenizer

# The date PROVENANCE.md records these weights were fetched, carried in the path
# the browser loads them from. Different weights are then a different URL, so a
# cached copy of the old encoder can never answer vectors the new one wrote.
# Moving it costs every returning searcher the whole download again, so it moves
# when the weights move and at no other time. The browser's copy is
# `ENCODER_DIRECTORY` in `frontend/src/lib/assist/encoder.ts`.
#
# A DATE and not the upstream commit, which the browser now also carries as
# `ENCODER_VERSION` and `config/idhazh.json` carries as `assist.model_revision`.
# The two say different things: this one names a directory on disk, that one
# names the bytes a second origin is asked for. Putting the commit in the path
# would rename the directory - and re-download 23 MB on every returning reader -
# the first time a revision was corrected without the bytes changing.
ENCODER_DIRECTORY: Final = "2026-08-22"

# Relative to the repository root, and the same directory the published page
# fetches. `frontend/static/` rather than `frontend/public/`: the latter is where
# the pipeline writes its payloads, which the site reads at BUILD time through
# the filesystem. Only `static/` is copied into the served bundle, so a vendored
# asset a browser fetches at runtime has to live there. Built from the
# identifier and the directory date above so the path cannot disagree with the
# identifier it serves. POSIX and digest-free, per CLAUDE.md section 2.
MODEL_RELDIR: Final = f"frontend/static/assist/models/{EMBEDDER_ID}/{ENCODER_DIRECTORY}"
ONNX_RELPATH: Final = f"{MODEL_RELDIR}/onnx/model_quantized.onnx"
TOKENIZER_RELPATH: Final = f"{MODEL_RELDIR}/tokenizer.json"

# The cap a run uses when nobody configured one, read off the contract so the
# number exists once. The knob is `assist.max_tokens`; it is not a safety guard
# but a statement of how far into an item the encoder reads, and the encoder's
# own position table stops it at 512. Measured 2026-08-26 over the 1886 embedded
# items of the six committed days: p95 is 217 tokens, so 256 reads 99.95 percent
# of everything published. `Embedder` takes the configured cap rather than this
# line, so this is a default and not the number a run truncates at. The browser
# twin is `MAX_TOKENS` in `frontend/src/lib/assist/loader.ts`, and
# `backend/tests/test_embed.py` pins it to the configured cap - to what ships,
# not to this line.
MAX_TOKENS: Final = AssistConfig().max_tokens


def session_options() -> Any:
    """The pinned arithmetic, in one place so a test reads the object `load` uses.

    Contract, not configuration. Float addition is not associative, so the
    thread count picks the order the partial sums accumulate in - and left
    alone onnxruntime takes that count from the host's cores. A knob here is a
    way for a vector to start depending on the machine that made it.
    """
    import onnxruntime

    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.execution_mode = onnxruntime.ExecutionMode.ORT_SEQUENTIAL
    return options


def build_tokenizer(root: Path, *, max_tokens: int = MAX_TOKENS) -> CompiledTokenizer:
    """Truncated at the cap and padded to nothing, which is what the browser does.

    Both settings are overrides, not requests. The committed `tokenizer.json`
    carries `truncation: 128` and a fixed `padding: 128` of its own, so a
    tokenizer built without these two lines silently reads half the text and
    pads the rest - and reports 128 tokens for every input, which is what makes
    the mistake hard to see.

    Padding is not free of meaning here. The encoder is dynamically quantised,
    so a pad token's own activations widen the range every real token is then
    measured against. Measured 2026-08-25 (Windows 11, 8 vCPU, onnxruntime
    1.29.0): padding one sentence out to the 256-token cap moves its vector by
    up to 1.6e-2 per component. The browser pads a lone query to nothing, so the
    runner does too.
    """
    return build_tokenizer_file(root / TOKENIZER_RELPATH, max_tokens=max_tokens)


def build_tokenizer_file(path: Path, *, max_tokens: int | None) -> CompiledTokenizer:
    from tokenizers import Tokenizer, Truncation

    tokenizer = Tokenizer.from_file(str(path))
    tokenizer.truncation = None if max_tokens is None else Truncation(max_length=max_tokens)
    tokenizer.padding = None
    return tokenizer.compile()


def build_encoder_session(model_path: Path) -> Any:
    import onnxruntime

    return onnxruntime.InferenceSession(
        str(model_path),
        session_options(),
        providers=["CPUExecutionProvider"],
    )


def encode_texts(
    session: Any, tokenizer: CompiledTokenizer, texts: list[str],
) -> list[list[float]]:
    """Mean-pool and L2-normalise text with the runner's pinned arithmetic."""
    import numpy as np

    vectors: list[list[float]] = []
    for text in texts:
        encoding = tokenizer.encode(text)
        ids = np.array([encoding.ids], dtype=np.int64)
        mask = np.array([encoding.attention_mask], dtype=np.int64)
        hidden = session.run(
            None,
            {
                "input_ids": ids,
                "attention_mask": mask,
                "token_type_ids": np.zeros_like(ids),
            },
        )[0]
        weights = mask[..., None].astype(np.float32)
        pooled = (hidden * weights).sum(axis=1) / np.clip(weights.sum(axis=1), 1e-9, None)
        unit_length = np.clip(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-9, None)
        vectors.append((pooled / unit_length)[0].tolist())
    return vectors


class Embedder:
    """Lazily loaded, because most runs of most stages never embed anything."""

    def __init__(self, root: Path, assist: AssistConfig | None = None) -> None:
        self._root = root
        self._assist = assist or AssistConfig()
        self._session: Any | None = None
        self._tokenizer: CompiledTokenizer | None = None

    @property
    def available(self) -> bool:
        return (self._root / ONNX_RELPATH).exists()

    def readable(self, text: str) -> bool:
        """Whether this text is worth a vector at all, by the configured readable share."""
        return is_readable(text, self._assist.min_readable_letter_share)

    def load(self) -> None:
        if self._session is not None and self._tokenizer is not None:
            return
        # Naming the provider stops a machine with a second one installed from
        # quietly answering with different kernels.
        self._session = build_encoder_session(self._root / ONNX_RELPATH)
        self._tokenizer = build_tokenizer(self._root, max_tokens=self._assist.max_tokens)

    def encode(self, texts: list[str]) -> list[list[float]]:
        """Mean-pooled, L2-normalised sentence vectors, in input order.

        One sequence per forward pass, whatever the caller hands over. That is
        the whole determinism story: a dynamically quantised encoder reads its
        activation scales off the tensor it is given, so sixteen sentences in
        one call each set the range the other fifteen are measured against.
        Measured 2026-08-25 (Windows 11, 8 vCPU, onnxruntime 1.29.0): two
        batches of sixteen that shared one sentence disagreed about it by up to
        1.5e-2 per component, which survives the int8 round trip and lands in
        the committed bytes.
        """
        if self._session is None or self._tokenizer is None:
            raise RuntimeError("the embedder was used before it was loaded")

        return encode_texts(self._session, self._tokenizer, texts)


class EncoderOnFirstUse:
    """An encoder that loads its weights the first time something asks for a vector.

    For a caller that embeds SOME of its items and cannot tell in advance which.
    `Embedder` is lazy about the file and strict about the call - it refuses to
    encode before `load()` - so a caller like that has to either load at start-up
    and pay for a shard whose items all failed, or write the same
    is-it-loaded-yet branch itself.

    It answers `None` rather than raising when the ONNX file is not in the
    checkout, so a measurement that needs a vector records nothing and the item
    still publishes (`docs/concepts/evaluation.md`).
    """

    def __init__(self, embedder: Embedder) -> None:
        self._embedder = embedder
        self._loaded = False

    def encode(self, texts: list[str]) -> list[list[float]]:
        if not self._loaded:
            self._embedder.load()
            self._loaded = True
        return self._embedder.encode(texts)


def encoder_if_committed(
    root: Path, assist: AssistConfig | None = None
) -> EncoderOnFirstUse | None:
    """An encoder for this checkout, or nothing when the weights are not in it.

    The weights are committed, so `None` means a partial checkout rather than a
    missing download - and the right answer to that is to measure less, not to
    fetch something at run time (Guardrail #1).
    """
    embedder = Embedder(root, assist)
    return EncoderOnFirstUse(embedder) if embedder.available else None
