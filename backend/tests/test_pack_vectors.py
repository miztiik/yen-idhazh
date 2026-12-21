"""Does a vector survive the bytes it is stored as, and does the browser read the encoder a day names?

The oracle is the round trip: quantise on the runner, commit, decode on the other side, and get the
same vector back to within the quantiser's own tolerance. A silent dtype or endianness mistake fails
here rather than showing up months later as bad search results nobody can explain.

The browser's copy of each constant a day carries is read as text from `frontend/src/lib/assist/`,
because `backend/` never imports frontend code. A copy that drifts from the runner's fails here.
"""

from __future__ import annotations

import base64
import hashlib
import math
import re

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT, read_text

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.base import SLUG_PATTERN
from idhazh.contracts.digest_day import DigestDay, DigestEmbeddings
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.pack_vectors import (
    DIMENSIONS,
    DTYPE,
    EMBEDDER_ID,
    cosine,
    dequantise,
    from_base64,
    quantise,
    to_base64,
)

# The browser's half of the same contract. POSIX and relative, per CLAUDE.md section 2.
ENCODER_TS_RELPATH = "frontend/src/lib/assist/encoder.ts"
LOADER_TS_RELPATH = "frontend/src/lib/assist/loader.ts"

# The committed knobs, and not the contract defaults: the file wins the moment it declares a key,
# so every gate on the cap or the directory is written against what ships.
SHIPPED = AppConfig.from_json(read_text(CONFIG_DIR / "idhazh.json"))


def unit(values: list[float]) -> list[float]:
    length = math.sqrt(sum(value * value for value in values)) or 1.0
    return [value / length for value in values]


class TestQuantisation:
    def test_a_vector_becomes_one_byte_per_dimension(self) -> None:
        raw = quantise(unit([1.0] * DIMENSIONS))
        assert len(raw) == DIMENSIONS

    def test_the_wrong_width_is_refused_rather_than_padded(self) -> None:
        with pytest.raises(ValueError):
            quantise([0.1] * 128)

    def test_the_round_trip_returns_a_unit_vector(self) -> None:
        restored = dequantise(quantise(unit([0.3, -0.7] * (DIMENSIONS // 2))))
        assert math.isclose(math.sqrt(sum(v * v for v in restored)), 1.0, rel_tol=1e-6)

    def test_a_negative_component_survives_the_round_trip(self) -> None:
        """The sign bit is the classic dtype mistake, so it gets its own assertion."""
        source = unit([-1.0 if index % 2 else 1.0 for index in range(DIMENSIONS)])
        restored = dequantise(quantise(source))
        assert all((a < 0) == (b < 0) for a, b in zip(source, restored, strict=True))

    def test_base64_is_ascii_and_reversible(self) -> None:
        """A hand-made vector of four repeating values is the worst case for int8.

        Normalising it leaves components near 0.01, which land on a handful of
        the 255 levels, so the relative error is far larger than a real
        embedding's. The tight tolerance belongs on a real encoder's vectors, in
        `test_search_encoder_client.py`.
        """
        source = unit([0.5, -0.25, 0.125, -0.0625] * (DIMENSIONS // 4))
        encoded = to_base64(source)
        assert encoded.isascii()
        assert cosine(source, from_base64(encoded)) > 0.99

    def test_base64_decodes_to_exactly_one_byte_per_dimension(self) -> None:
        encoded = to_base64(unit([0.1] * DIMENSIONS))
        assert len(base64.b64decode(encoded)) == DIMENSIONS


class TestOneEncoderTwoRuntimes:
    """The browser's copy of the encoder constants, checked against the runner's.

    A drift gate, not an import. `backend/` never imports frontend code; it
    reads that file as text, the same way the schema gate compares generated
    artifacts across the boundary.

    The gate is needed because `search.ts` refuses a payload whose `model_id` is
    not the browser's copy of `EMBEDDER_ID`. Let the two strings separate and the
    failure is total and silent: either every committed day stops being
    searchable, or a foreign payload is accepted and ranked. Neither shows up in
    a type check, a lint, or a build.
    """

    def constant(self, name: str) -> str:
        source = (REPO_ROOT / ENCODER_TS_RELPATH).read_text(encoding="utf-8")
        found = re.search(rf"^export const {name} = '([^']*)';$", source, re.MULTILINE)
        assert found is not None, f"{ENCODER_TS_RELPATH} no longer declares {name}"
        return found.group(1)

    def weights_directory(self) -> str:
        """Where the search encoder and the work stage read the weights from."""
        encoding = SHIPPED.classification_encoding
        assert encoding is not None, "config/idhazh.json declares no classification_encoding"
        return str(encoding.asset_directory)

    def test_the_browser_names_the_identifier_the_runner_stamps(self) -> None:
        assert self.constant("ENCODER_ID") == EMBEDDER_ID

    def test_the_identifier_is_writable_into_a_payload(self) -> None:
        """`model_id` is a slug, so the upstream mixed-case name cannot win.

        This is the whole reason the runner's string is the reconciled one. A
        reconciliation that picked the other name would fail here rather than
        at the moment a day is published.
        """
        assert re.fullmatch(SLUG_PATTERN, EMBEDDER_ID) is not None

    def test_the_browser_loads_the_directory_the_runner_reads(self) -> None:
        """A version in the path is a cache boundary only if both sides use it.

        The directory has to be under `frontend/static/`, because that is the
        only directory copied into the served bundle. Under `public/` the runner
        still finds the weights and every browser gets a 404.
        """
        assert self.weights_directory() == (
            f"frontend/static/assist/models/{EMBEDDER_ID}/{self.constant('ENCODER_DIRECTORY')}"
        )

    def test_the_versioned_directory_is_the_one_on_disk(self) -> None:
        """A rename that missed the weights is a 404 nothing else would catch."""
        assert (REPO_ROOT / self.weights_directory()).is_dir()

    def test_the_browser_pins_the_fetch_to_the_revision_the_config_names(self) -> None:
        """The browser may fetch the encoder elsewhere. Both sides name one commit.

        Let these separate and the failover asks a second origin for one commit
        while the manifest below describes another, so every digest misses and
        every reader our own origin failed gets nothing - a total failure with
        no error anywhere until a reader hits it.

        Forty hex is asserted here as well as in the contract because the
        browser's copy is a literal the contract never sees. A branch name would
        hand back whatever was uploaded last, which makes a fixed digest a coin
        flip.
        """
        revision = self.constant("ENCODER_VERSION")
        assert re.fullmatch(r"[0-9a-f]{40}", revision) is not None
        assert revision == AssistConfig().model_revision

    def test_every_committed_weight_matches_its_recorded_digest(self) -> None:
        """The manifest is checked against the bytes here, not on a reader's device.

        This is what stops the failover failing closed for everyone. A manifest
        that drifts from the weights - a re-fetch, a re-quantise, an edited
        `config.json` - would discard every set a browser fetched and leave no
        trace except readers with no search. Hashing 23 MB of committed,
        fixed-size files costs about 60 ms and is not a walk over anything a run
        appends to (Guardrail #12).
        """
        digests = AssistConfig().model_digests
        assert set(digests) == {
            "config.json",
            "onnx/model_quantized.onnx",
            "special_tokens_map.json",
            "tokenizer.json",
            "tokenizer_config.json",
        }
        for relpath, expected in sorted(digests.items()):
            weight = REPO_ROOT / self.weights_directory() / relpath
            assert weight.is_file(), f"{relpath} is in the manifest and not on disk"
            got = hashlib.sha256(weight.read_bytes()).hexdigest()
            assert got == expected, f"{relpath} is not the bytes the manifest describes"

    def test_the_browser_guards_against_the_width_the_runner_writes(self) -> None:
        """The browser refuses a day before downloading, so it needs the width."""
        source = (REPO_ROOT / ENCODER_TS_RELPATH).read_text(encoding="utf-8")
        found = re.search(r"^export const ENCODER_DIMENSIONS = (\d+);$", source, re.MULTILINE)
        assert found is not None, f"{ENCODER_TS_RELPATH} no longer declares ENCODER_DIMENSIONS"
        assert int(found.group(1)) == DIMENSIONS

    def test_the_browser_reads_a_query_exactly_as_far_as_the_runner_read_the_items(
        self,
    ) -> None:
        """The cap moved into `config/`, and the browser's copy is still a literal.

        A query read further than the items it is matched against is a different
        question, and nothing about that failure is visible: no error, no 404,
        just worse results. The browser cannot import `config/idhazh.json` -
        that reader is server-only - so until it can, this gate is what stops
        the two numbers separating.

        The subject is the committed `assist.max_tokens` and not the contract
        default, and that is what separates this mirror from the ones in
        `backend/tests/contracts/`. Those pin a frontend fallback that
        `config/` is merged over, so the default is the number a fallback has to
        match. `loader.ts` has no merge behind it: its literal is the only cap a
        tab ever uses. So the number it has to match is the one the runner
        truncated the items at, which is the committed knob. Written against the
        default, this gate stayed green while an edit to `config/idhazh.json`
        moved the runner and left the browser behind.
        """
        source = (REPO_ROOT / LOADER_TS_RELPATH).read_text(encoding="utf-8")
        found = re.search(r"^export const MAX_TOKENS = (\d+);$", source, re.MULTILINE)
        assert found is not None, f"{LOADER_TS_RELPATH} no longer declares MAX_TOKENS"
        assert int(found.group(1)) == SHIPPED.assist.max_tokens, (
            f"{LOADER_TS_RELPATH} reads a query to {found.group(1)} tokens and the "
            f"runner read the items to {SHIPPED.assist.max_tokens}; move both or neither"
        )


class TestDayPayload:
    def test_the_block_describes_itself(self) -> None:
        block = DigestEmbeddings(model_id=EMBEDDER_ID, dimensions=DIMENSIONS, dtype=DTYPE)
        assert block.dimensions == DIMENSIONS
        assert block.dtype == "int8"

    def test_a_day_with_no_block_is_valid(self, digest_day_ok: DigestDay) -> None:
        assert digest_day_ok.embeddings is None
