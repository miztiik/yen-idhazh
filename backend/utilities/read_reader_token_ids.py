"""Which token ids does the reader's tokenizer read, under Node and under Bun?

The reader is the browser tab that embeds a query. `frontend/scripts/tokenize-like-the-reader.mjs`
runs the frontend's installed library over the committed tokenizer files with the cap assigned as
`loader.ts` assigns it. This module runs that script once per runtime with the texts on stdin, and
never as arguments, because a text is a stranger's words.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Final

READER_SCRIPT: Final = "frontend/scripts/tokenize-like-the-reader.mjs"
RUNTIMES: Final = ("node", "bun")


def read_reader_token_ids(
    root: Path, runtime: str, texts: list[str], cap: int, *, timeout_seconds: float
) -> tuple[str, list[list[int]]]:
    """The runtime's own version string and the ids it read, one list per text, in order."""
    if runtime not in RUNTIMES:
        raise ValueError(f"the reader's tokenizer is run under {RUNTIMES}, not {runtime!r}")
    executable = shutil.which(runtime)
    if executable is None:
        raise RuntimeError(f"Install {runtime} to read the reader's token ids")
    command = [executable, READER_SCRIPT, "--max-tokens", str(cap)]
    if runtime == "bun":
        command = [executable, "--no-install", "run", READER_SCRIPT, "--max-tokens", str(cap)]
    run = subprocess.run(
        command,
        cwd=root,
        input=json.dumps(texts).encode("ascii"),
        capture_output=True,
        timeout=timeout_seconds,
        check=False,
    )
    if run.returncode != 0:
        # The script words its own faults and names a library fault by type, never by message.
        raise RuntimeError(f"the reader's tokenizer script failed: {run.stderr.decode()[-300:]}")
    answer = json.loads(run.stdout)
    if answer["max_tokens"] != cap or len(answer["ids"]) != len(texts):
        raise RuntimeError("the reader's tokenizer script did not answer the request it was given")
    ids: list[list[int]] = answer["ids"]
    return f"{answer['runtime']}; transformers.js {answer['library_version']}", ids
