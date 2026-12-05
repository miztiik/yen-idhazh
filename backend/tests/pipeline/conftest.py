"""Bind pipeline stage tests to this worker's real loopback Top stories service."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _bind_pipeline_top_stories_api(live_top_stories_api: str) -> None:
    del live_top_stories_api
