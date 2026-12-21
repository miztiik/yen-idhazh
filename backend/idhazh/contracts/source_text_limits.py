"""How large may one source-text call be, and how long may it take?

The `source_text` block of `config/host-probes.json`. The TypeScript listener owns
that file (`services/host-probes/src/source-text/declare-source-text-config.ts`);
this is the small hand copy Python needs of it, so the client's own bounds come from
the same committed numbers the listener enforces. `test_source_text_binding.py`
holds the copy in step by asking a real listener which limits it keeps.
"""

from __future__ import annotations

from typing import Annotated

from pydantic import Field

from idhazh.contracts.base import Model


class SourceTextLimits(Model):
    max_request_bytes: Annotated[int, Field(ge=1)]
    request_timeout_seconds: Annotated[int, Field(ge=1, le=3600)]
