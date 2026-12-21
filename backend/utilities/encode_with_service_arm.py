"""What does the TypeScript search encoder make of a text, reached the way production reaches it?

Vectors come only through the real route and `SearchEncoderClient`: the committed address and the
lease are the client's, and the run must be wrapped by
`services/text-encoder/src/run-search-encoder-task.ts`. Token ids are not on the wire - the route
answers a count - so they come from the service's own loader through
`services/text-encoder/scripts/read-search-token-ids.ts`. That script reports the identity it
loaded, and it must equal the running process's identity: ids from another model, graph level or
library version would not be the process's ids, and the call raises instead of returning them.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Final

from pydantic import ValidationError

from idhazh.ask_search_encoder import (
    SEARCH_ENCODER_BINDING_VARIABLE,
    SearchEncoderClient,
    SearchEncoderError,
)
from idhazh.contracts.search_encoder_binding import SearchBinding
from idhazh.declare_encoder_protocol import Encoder

SERVICE_TOKEN_IDS_SCRIPT: Final = "services/text-encoder/scripts/read-search-token-ids.ts"
_WRAPPER: Final = "services/text-encoder/src/run-search-encoder-task.ts"


def service_encoder(cap: int, config_dir: Path) -> Encoder:
    """The production client, read to `cap` tokens. Its first `encode` needs the wrapped process."""
    return SearchEncoderClient(max_tokens=cap, config_dir=config_dir)


def read_service_identity() -> dict[str, Any]:
    """What the running process says it is, from its binding; never the lease it carries."""
    raw = os.environ.get(SEARCH_ENCODER_BINDING_VARIABLE)
    if not raw:
        raise SearchEncoderError(f"the run has no search encoder; run it with {_WRAPPER}")
    try:
        binding = SearchBinding.model_validate_json(raw)
    except ValidationError:
        # A validation error prints the value it refused, and the binding holds a lease.
        raise ValueError(
            f"{SEARCH_ENCODER_BINDING_VARIABLE} is not a search encoder binding"
        ) from None
    identity: dict[str, Any] = binding.encoder.model_dump(mode="json")
    return identity


def service_token_ids(
    root: Path, texts: list[str], cap: int, *, timeout_seconds: float
) -> list[list[int]]:
    """The ids the service's loader reads, cut at `cap`, from a process that is the running one."""
    bun = shutil.which("bun")
    if bun is None:
        raise RuntimeError("Install Bun to read the service's token ids")
    body = json.dumps({"texts": texts, "max_tokens": cap}).encode("ascii")
    run = subprocess.run(
        [bun, "--no-install", "run", SERVICE_TOKEN_IDS_SCRIPT],
        cwd=root,
        input=body,
        capture_output=True,
        timeout=timeout_seconds,
        check=False,
    )
    if run.returncode != 0:
        # The script's messages are its own and never quote a text.
        raise RuntimeError(f"the service's token-id script failed: {run.stderr.decode()[-300:]}")
    answer = json.loads(run.stdout)
    if answer["encoder"] != read_service_identity():
        raise RuntimeError(
            "the token-id script loaded a different encoder than the running process"
        )
    ids: list[list[int]] = answer["ids"]
    if len(ids) != len(texts):
        raise RuntimeError(f"the token-id script answered {len(ids)} lists for {len(texts)} texts")
    return ids
