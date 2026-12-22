"""Declare the unit-vector interface used by encoder callers."""

from __future__ import annotations

from typing import Protocol


class Encoder(Protocol):
    """Turn input texts into unit vectors in the same order."""

    def encode(self, texts: list[str]) -> list[list[float]]: ...
