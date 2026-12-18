"""Record only exception types and operations during a failed native smoke test."""

import json
import os
import sys
from collections.abc import Callable
from pathlib import Path
from types import FrameType, TracebackType

STARTUP_OPERATIONS = {
    "run_unieval_worker", "load_unieval", "arm_parent_exit", "read_process_identity",
    "load_unieval_resources", "read_sentence_directory",
}
MODEL_FILES = {
    "config.json", "pytorch_model.bin", "special_tokens_map.json", "spiece.model",
    "tokenizer.json", "tokenizer_config.json", "punkt_tab.zip", "collocations.tab",
    "sent_starters.txt", "abbrev_types.txt", "ortho_context.tab",
}


def observe_exception(frame: FrameType, event: str, detail: object) -> None:
    if event != "exception" or not isinstance(detail, tuple) or len(detail) != 3:
        return
    _, exception, frames = detail
    cause = exception.__context__ or exception
    frames = cause.__traceback__ or frames
    while isinstance(frames, TracebackType) and frames.tb_next is not None:
        frames = frames.tb_next
    filename = (
        Path(cause.filename).name
        if isinstance(cause, OSError) and isinstance(cause.filename, str)
        else None
    )
    with Path(os.environ["IDHAZH_UNIEVAL_DIAGNOSTICS"]).open("a", encoding="utf-8") as output:
        output.write(json.dumps({
            "operation": frame.f_code.co_name,
            "exception_type": type(cause).__name__,
            "origin": frames.tb_frame.f_code.co_name if isinstance(frames, TracebackType) else None,
            "asset": filename if filename in MODEL_FILES else None,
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
