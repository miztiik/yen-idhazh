"""What does one parity run hold fixed while its statistics are read?

The checkout, the committed settings, the named inputs and the thresholds, and the two numbers that
bound a child process and a printed table. A statistic takes this and nothing about how it was
asked for, so the command line is read once, in `measure_encoder_parity.py`.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh.config import Settings
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.knobs.classification_encoding import ClassificationEncodingConfig
from utilities.judge_parity_readings import Thresholds
from utilities.read_parity_inputs import ParityInputs

#: The statistics of Table P that the committed graph level reads, as the plan numbers them.
STATISTICS: Final = ("p1", "p2", "p3", "p4", "p5", "p7")


@dataclass(frozen=True, slots=True)
class ParityRun:
    root: Path
    settings: Settings
    inputs: ParityInputs
    thresholds: Thresholds
    #: Which of `STATISTICS` are read.
    statistics: frozenset[str]
    #: Caps the dropped-token distribution is read at.
    reported_caps: tuple[int, ...]
    #: Bound on one child process (a tokenizer script, the label command).
    subprocess_timeout_seconds: float
    #: How many times each arm encodes the named day's texts for the speed comparison.
    timing_passes: int

    @property
    def assist(self) -> AssistConfig:
        return self.settings.app.assist

    @property
    def encoding(self) -> ClassificationEncodingConfig:
        encoding = self.settings.app.classification_encoding
        if encoding is None:
            raise ValueError("config/idhazh.json declares no classification_encoding")
        return encoding

    @property
    def cap(self) -> int:
        """The one cap both the search vectors and the article tags read to."""
        if self.encoding.max_tokens != self.assist.max_tokens:
            raise ValueError(
                "assist.max_tokens and classification_encoding.max_tokens differ; "
                "the instrument reads one cap"
            )
        return self.assist.max_tokens
