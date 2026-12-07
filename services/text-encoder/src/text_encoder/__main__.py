"""How does the job start exactly one offline encoder listener?"""

import argparse
import logging
import os
import socket
import sys
import threading
from pathlib import Path
from typing import TextIO

import uvicorn
from local_api_host.configure_server import create_server_config
from local_api_host.propagate_trace_context import create_root_operation
from local_api_host.run_server import run_server

from text_encoder.create_app import create_app
from text_encoder.declare_contracts import EventData
from text_encoder.emit_events import emit_event
from text_encoder.load_preset import load_preset, load_settings
from text_encoder.reserve_event_stream import reserve_event_stream


def main(event_stream: TextIO) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=event_stream)
    for handler in logging.getLogger().handlers:
        handler.addFilter(lambda record: record.name == "text_encoder.events")
    parser = argparse.ArgumentParser()
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--preset", type=Path, required=True)
    parser.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    # Third-party diagnostics can include paths and raw inputs; only native events leave.
    for name in ("transformers", "sentence_transformers", "huggingface_hub"):
        logging.getLogger(name).disabled = True
    settings = load_settings(args.settings)
    app = create_app(
        settings, load_preset(args.preset), args.assets, os.environ.pop("TEXT_ENCODER_LEASE")
    )
    listener = settings.host.listener
    family = socket.AF_INET6 if listener.host == "::1" else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as bound:
        bound.bind((listener.host, listener.port))
        bound.listen()
        server = uvicorn.Server(create_server_config(app, settings.host))

        def observe_job() -> None:
            os.read(sys.stdin.fileno(), 1)
            server.should_exit = True

        threading.Thread(target=observe_job, daemon=True).start()
        run_server(server, [bound])


if __name__ == "__main__":
    with reserve_event_stream() as event_stream:
        try:
            main(event_stream)
        except Exception:
            emit_event(
                create_root_operation(),
                EventData(phase="failed", code="STARTUP_FAILED"),
                lifecycle=True,
            )
            raise SystemExit(1) from None
