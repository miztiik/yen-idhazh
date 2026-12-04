"""Which explicit memory sampling override did the workflow supply?"""

from __future__ import annotations

import os
from collections.abc import Mapping


def memory_override(environ: Mapping[str, str] | None = None) -> bool | None:
    """Resolve the workflow memory choice without accepting truthy strings."""
    environment = os.environ if environ is None else environ
    request = environment.get("MEMORY_PROFILING", "inherit")
    if request == "inherit":
        return None
    if request == "on":
        return True
    if request == "off":
        return False
    raise ValueError("MEMORY_PROFILING must be inherit, on or off")
