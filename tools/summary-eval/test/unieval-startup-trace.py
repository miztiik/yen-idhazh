"""Record only exception types and operations during a failed native smoke test."""

import json
import os
import sys
from collections.abc import Callable
from pathlib import Path
from types import FrameType, TracebackType

STARTUP_OPERATIONS = {
    "run_unieval_worker", "load_unieval", "arm_parent_exit", "read_process_identity",
}


def observe_exception(frame: FrameType, event: str, detail: object) -> None:
    if event != "exception" or not isinstance(detail, tuple) or len(detail) != 3:
        return
    _, exception, frames = detail
    while isinstance(frames, TracebackType) and frames.tb_next is not None:
        frames = frames.tb_next
    with Path(os.environ["IDHAZH_UNIEVAL_DIAGNOSTICS"]).open("a", encoding="utf-8") as output:
        output.write(json.dumps({
            "operation": frame.f_code.co_name,
            "exception_type": type(exception).__name__,
            "origin": frames.tb_frame.f_code.co_name if isinstance(frames, TracebackType) else None,
        }) + "\n")


def trace_startup(
    frame: FrameType, event: str, _detail: object,
) -> Callable[[FrameType, str, object], None] | None:
    module = frame.f_globals.get("__name__", "")
    if event == "call" and module.startswith("summary_evaluator.") \
            and frame.f_code.co_name in STARTUP_OPERATIONS:
        frame.f_trace_lines = False
        return observe_exception
    return None


if "IDHAZH_UNIEVAL_DIAGNOSTICS" in os.environ:
    sys.settrace(trace_startup)
