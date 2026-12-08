"""How does the cluster child keep diagnostics separate from validated stderr events?"""

import os
import sys
from collections.abc import Iterator
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from typing import TextIO


@contextmanager
def reserve_event_stream() -> Iterator[TextIO]:
    stdout, stderr = sys.stdout.fileno(), sys.stderr.fileno()
    sys.stdout.flush()
    sys.stderr.flush()
    with (
        os.fdopen(os.dup(stdout), "wb") as saved_stdout,
        os.fdopen(os.dup(stderr), "w", encoding="utf-8", buffering=1) as events,
        open(os.devnull, "w", encoding="utf-8") as sink,
    ):
        try:
            os.dup2(sink.fileno(), stdout)
            os.dup2(sink.fileno(), stderr)
            with redirect_stdout(sink), redirect_stderr(sink):
                yield events
        finally:
            os.dup2(saved_stdout.fileno(), stdout)
            os.dup2(events.fileno(), stderr)
